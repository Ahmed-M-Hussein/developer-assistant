package reviewdesk

import com.google.gson.Gson
import com.google.gson.JsonSyntaxException
import java.io.IOException
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.net.http.HttpTimeoutException
import java.time.Duration
import java.util.Base64

class Reply(val status: Int, val contentType: String, val body: ByteArray)

interface TokenStore {
    fun get(server: String): String?
    fun set(server: String, token: String?)
}

/** Answers the page's requests. A token only goes to the HTTPS server it was saved for, and never back to the page. */
class AzureClient(private val tokens: TokenStore, private val http: () -> HttpClient) {
    private class Call(
        val url: String? = null, val method: String? = null, val accept: String? = null, val contentType: String? = null, val body: String? = null,
        val server: String? = null, val token: String? = null,
    )

    fun handle(path: String, json: String): Reply = try {
        val call = Gson().fromJson(json, Call::class.java) ?: throw IllegalArgumentException("Empty request.")
        when (path) {
            "/_request" -> send(call)
            "/_connect" -> connect(call)
            "/_forget" -> { tokens.set(serverUrl(call.server), null); message(200, "Removed.") }
            else -> message(404, "Not found.")
        }
    } catch (e: IllegalArgumentException) {
        message(400, e.message ?: "Invalid request.")
    } catch (e: JsonSyntaxException) {
        message(400, "Invalid request.")
    } catch (e: HttpTimeoutException) {
        message(504, "Azure DevOps did not respond within 30 seconds.")
    } catch (e: IOException) {
        message(502, "Could not reach Azure DevOps: ${e.message ?: e.javaClass.simpleName}")
    }

    private fun connect(call: Call): Reply {
        val server = serverUrl(call.server)
        val token = call.token.orEmpty().trim()
        if (token.isNotEmpty()) tokens.set(server, token)
        else require(tokens.get(server) != null) { "Enter an Azure DevOps personal access token." }
        return message(200, "Saved.")
    }

    private fun send(call: Call): Reply {
        val uri = URI.create(call.url.orEmpty())
        val token = tokenFor(uri) ?: return message(401, "Open Settings and enter an access token for this Azure DevOps server.")
        val method = call.method ?: "GET"
        require(method in methods) { "Unsupported method." }
        val body = call.body?.let { HttpRequest.BodyPublishers.ofString(it) } ?: HttpRequest.BodyPublishers.noBody()
        val request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(30)).method(method, body)
            .header("Accept", call.accept ?: "*/*")
            .header("Authorization", "Basic " + Base64.getEncoder().encodeToString(":$token".toByteArray()))
        call.contentType?.let { request.header("Content-Type", it) }
        val response = http().send(request.build(), HttpResponse.BodyHandlers.ofByteArray())
        val status = response.statusCode()
        signInFailure(status)?.let { return it }
        return Reply(status, response.headers().firstValue("Content-Type").orElse("application/octet-stream"), response.body())
    }

    /** Finds the token for the longest saved server URL that contains [uri]. */
    private fun tokenFor(uri: URI): String? {
        val path = uri.rawPath.orEmpty()
        require(uri.scheme == "https" && uri.host != null && uri.rawUserInfo == null) { "Only HTTPS Azure DevOps servers are supported." }
        require(path.split("/").none { it.replace("%2e", ".", ignoreCase = true) in setOf(".", "..") }) { "Invalid path." }
        val origin = "https://" + uri.rawAuthority.lowercase()
        // Walk up the path: /tfs/Collection/_apis, /tfs/Collection, /tfs, then the origin itself.
        var base = path.trimEnd('/')
        while (true) {
            tokens.get(origin + base)?.let { return it }
            if (base.isEmpty()) return null
            base = base.substringBeforeLast('/')
        }
    }

    private fun serverUrl(value: String?): String {
        val uri = URI.create(value.orEmpty())
        require(uri.scheme == "https" && uri.host != null && uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null) {
            "Enter an HTTPS server URL. Access tokens are not sent over HTTP."
        }
        return "https://" + uri.rawAuthority.lowercase() + uri.rawPath.orEmpty().trimEnd('/')
    }

    companion object {
        private val methods = setOf("GET", "POST", "PUT", "PATCH", "DELETE")
        /** Azure answers a bad token with 401, a sign-in page (203) or a redirect to one. */
        fun signInFailure(status: Int): Reply? =
            if (status == 401 || status == 203 || status in 300..399)
                message(401, "Azure DevOps did not accept the access token. Check that it has not expired, then save it again in Settings.")
            else null
        fun message(status: Int, text: String) =
            Reply(status, "application/json", Gson().toJson(mapOf("message" to text)).toByteArray())
    }
}
