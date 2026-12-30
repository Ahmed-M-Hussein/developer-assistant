package reviewdesk

import com.google.gson.Gson
import com.google.gson.JsonObject
import com.google.gson.JsonSyntaxException
import com.intellij.credentialStore.generateServiceName
import com.intellij.ide.BrowserUtil
import com.intellij.ide.passwordSafe.PasswordSafe
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.PathManager
import com.intellij.openapi.diagnostic.logger
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.ui.components.JBLabel
import com.intellij.ui.content.ContentFactory
import com.intellij.ui.jcef.JBCefApp
import com.intellij.ui.jcef.JBCefBrowser
import com.intellij.util.net.ssl.CertificateManager
import org.cef.browser.CefBrowser
import org.cef.browser.CefFrame
import org.cef.callback.CefCallback
import org.cef.callback.CefJSDialogCallback
import org.cef.handler.CefJSDialogHandler.JSDialogType
import org.cef.handler.CefJSDialogHandlerAdapter
import org.cef.handler.CefLifeSpanHandlerAdapter
import org.cef.handler.CefRequestHandlerAdapter
import org.cef.handler.CefResourceHandler
import org.cef.handler.CefResourceHandlerAdapter
import org.cef.handler.CefResourceRequestHandler
import org.cef.handler.CefResourceRequestHandlerAdapter
import org.cef.misc.BoolRef
import org.cef.misc.IntRef
import org.cef.misc.StringRef
import org.cef.network.CefRequest
import org.cef.network.CefResponse
import java.net.URI
import java.net.URLDecoder
import java.net.http.HttpClient
import java.nio.file.Files
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.time.Duration
import java.util.Optional
import java.util.concurrent.ConcurrentHashMap

// Never reaches the network: every request to this origin is answered by the plugin.
private const val ORIGIN = "https://review-desk.localhost"

class ReviewDeskToolWindow : ToolWindowFactory, DumbAware {
    override fun createToolWindowContent(project: Project, toolWindow: ToolWindow) {
        val contents = ContentFactory.getInstance()
        if (!JBCefApp.isSupported()) {
            toolWindow.contentManager.addContent(contents.createContent(JBLabel("Review Desk needs an IDE runtime with JCEF."), null, false))
            return
        }
        val browser = JBCefBrowser("about:blank")
        val client = browser.jbCefClient
        client.addRequestHandler(Requests(project), browser.cefBrowser)
        client.addLifeSpanHandler(Popups(), browser.cefBrowser)
        client.addJSDialogHandler(Dialogs(project), browser.cefBrowser)
        val content = contents.createContent(browser.component, null, false)
        content.setDisposer(browser)
        toolWindow.contentManager.addContent(content)
        browser.loadURL("$ORIGIN/index.html")
    }
}

private fun isOurs(url: String) = url.startsWith("$ORIGIN/")

private fun openOutside(url: String) {
    val scheme = runCatching { URI.create(url).scheme?.lowercase() }.getOrNull()
    if (scheme in setOf("http", "https", "release-merger")) BrowserUtil.browse(url)
}

/** Links to other sites open in the user's browser; Review Desk pages stay in the tool window. */
private class Popups : CefLifeSpanHandlerAdapter() {
    override fun onBeforePopup(browser: CefBrowser, frame: CefFrame?, url: String, name: String?): Boolean {
        if (isOurs(url)) browser.loadURL(url) else openOutside(url)
        return true
    }
}

/** The pages ask for confirmation before merging or deleting, so show those questions as IDE dialogs. */
private class Dialogs(private val project: Project) : CefJSDialogHandlerAdapter() {
    override fun onJSDialog(
        browser: CefBrowser, originUrl: String?, type: JSDialogType, text: String?, defaultText: String?,
        callback: CefJSDialogCallback, suppress: BoolRef,
    ): Boolean {
        if (type == JSDialogType.JSDIALOGTYPE_PROMPT) return false
        ApplicationManager.getApplication().invokeLater {
            if (type == JSDialogType.JSDIALOGTYPE_CONFIRM) {
                val answer = Messages.showOkCancelDialog(project, text.orEmpty(), "Review Desk", Messages.getOkButton(), Messages.getCancelButton(), Messages.getQuestionIcon())
                callback.Continue(answer == Messages.OK, "")
            } else {
                Messages.showInfoMessage(project, text.orEmpty(), "Review Desk")
                callback.Continue(true, "")
            }
        }
        return true
    }
}

private class Requests(private val project: Project) : CefRequestHandlerAdapter() {
    override fun onBeforeBrowse(browser: CefBrowser, frame: CefFrame, request: CefRequest, userGesture: Boolean, redirect: Boolean): Boolean {
        val url = request.url
        if (isOurs(url) || url == "about:blank") return false
        if (userGesture) openOutside(url)
        return true
    }

    override fun getResourceRequestHandler(
        browser: CefBrowser?, frame: CefFrame?, request: CefRequest, navigation: Boolean, download: Boolean, initiator: String?, disableDefault: BoolRef?,
    ): CefResourceRequestHandler? {
        if (!isOurs(request.url)) return null
        return object : CefResourceRequestHandlerAdapter() {
            override fun getResourceHandler(browser: CefBrowser?, frame: CefFrame?, request: CefRequest): CefResourceHandler = PluginResponse(project)
        }
    }
}

/**
 * Serves one page file, or passes one POST to [AzureClient] off the browser thread.
 * The adapter supplies the methods that 2026.2 added to the interface; they hand over to the ones here.
 */
private class PluginResponse(private val project: Project) : CefResourceHandlerAdapter() {
    @Volatile private var reply = AzureClient.message(500, "Review Desk could not handle this request.")
    private var offset = 0

    override fun processRequest(request: CefRequest, callback: CefCallback): Boolean {
        val path = URI.create(request.url).path
        // ide.js sends the data in a header, because some IDE versions deliver an empty POST body.
        val body = if (request.method == "POST") URLDecoder.decode(request.getHeaderByName("X-Review-Desk").orEmpty(), Charsets.UTF_8) else null
        ApplicationManager.getApplication().executeOnPooledThread {
            try {
                reply = when {
                    body == null -> page(path)
                    path == "/_open" -> openLocalFile(project, body)
                    path == "/_save" -> saveFile(project, body)
                    path == "/_state" -> SavedSettings.reply()
                    path == "/_store" -> SavedSettings.store(body)
                    else -> azure.handle(path, body)
                }
            } catch (e: Exception) {
                logger<PluginResponse>().warn("Review Desk request failed", e)
            } finally {
                callback.Continue()
            }
        }
        return true
    }

    override fun getResponseHeaders(response: CefResponse, length: IntRef, redirect: StringRef) {
        response.status = reply.status
        response.mimeType = reply.contentType.substringBefore(';').trim()
        response.setHeaderByName("Content-Type", reply.contentType, true)
        response.setHeaderByName("Cache-Control", "no-store", true)
        response.setHeaderByName("X-Content-Type-Options", "nosniff", true)
        response.setHeaderByName("Content-Security-Policy", CSP, true)
        length.set(reply.body.size)
    }

    override fun readResponse(out: ByteArray, max: Int, read: IntRef, callback: CefCallback): Boolean {
        val count = minOf(max, reply.body.size - offset)
        if (count <= 0) { read.set(0); return false }
        reply.body.copyInto(out, 0, offset, offset + count)
        offset += count
        read.set(count)
        return true
    }

    override fun cancel() {}

    private fun page(path: String): Reply {
        val name = path.removePrefix("/")
        val type = types[name.substringAfterLast('.', "")]
        val bytes = if (type != null && '/' !in name) javaClass.getResourceAsStream("/review-desk/$name")?.use { it.readBytes() } else null
        return if (bytes == null) AzureClient.message(404, "Not found.") else Reply(200, type!!, bytes)
    }

    companion object {
        private const val CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; base-uri 'none'; form-action 'self'"
        private val types = mapOf("html" to "text/html; charset=utf-8", "js" to "text/javascript; charset=utf-8", "css" to "text/css; charset=utf-8", "png" to "image/png")
        private val azure = AzureClient(SavedTokens) { http }
        // Uses the IDE's proxy settings and its accepted certificates.
        private val http by lazy {
            HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(30)).followRedirects(HttpClient.Redirect.NEVER)
                .sslContext(CertificateManager.getInstance().sslContext).build()
        }
    }
}

/** The page's settings, without tokens. Written at once, because the IDE can close without saving its own settings. */
private object SavedSettings {
    private val file = Path.of(PathManager.getConfigPath(), "review-desk.json")
    private class Change(val key: String? = null, val value: String? = null)

    private fun read(): JsonObject =
        try { Gson().fromJson(Files.readString(file), JsonObject::class.java) ?: JsonObject() }
        catch (e: NoSuchFileException) { JsonObject() }
        catch (e: JsonSyntaxException) { JsonObject() }

    @Synchronized fun reply() = Reply(200, "application/json", read().toString().toByteArray())

    @Synchronized fun store(json: String): Reply {
        val change = Gson().fromJson(json, Change::class.java)
        val key = change?.key ?: return AzureClient.message(400, "Invalid request.")
        val settings = read()
        if (change.value == null) settings.remove(key) else settings.addProperty(key, change.value)
        // Replace the file in one step, so closing the IDE halfway cannot damage it.
        val next = file.resolveSibling("review-desk.json.tmp")
        Files.writeString(next, settings.toString())
        Files.move(next, file, StandardCopyOption.REPLACE_EXISTING)
        return AzureClient.message(200, "Saved.")
    }
}

/** Tokens in the IDE's Password Safe, read once per IDE session. */
private object SavedTokens : TokenStore {
    private val cache = ConcurrentHashMap<String, Optional<String>>()
    private fun key(server: String) = PasswordKey.of(generateServiceName("Review Desk", server))

    override fun get(server: String): String? =
        cache.computeIfAbsent(server) { Optional.ofNullable(PasswordSafe.instance.getPassword(key(it))) }.orElse(null)

    override fun set(server: String, token: String?) {
        PasswordSafe.instance.setPassword(key(server), token)
        cache[server] = Optional.ofNullable(token)
    }
}
