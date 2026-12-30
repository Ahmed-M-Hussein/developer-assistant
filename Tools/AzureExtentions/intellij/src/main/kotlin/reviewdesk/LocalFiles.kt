package reviewdesk

import com.google.gson.Gson
import com.google.gson.JsonSyntaxException
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.project.Project
import com.intellij.openapi.roots.ProjectRootManager
import com.intellij.openapi.ui.MessageType
import com.intellij.openapi.util.Computable
import com.intellij.openapi.util.text.StringUtil
import com.intellij.openapi.vcs.ProjectLevelVcsManager
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.openapi.wm.WindowManager
import java.awt.FileDialog
import java.io.IOException
import java.net.URLDecoder
import java.nio.file.Files
import java.nio.file.Path

private class FileRequest(
    val repository: String? = null, val paths: List<String>? = null, val line: Int? = null, val name: String? = null, val text: String? = null,
)

/** Opens the project's own copy of a repository file in the editor. */
fun openLocalFile(project: Project, json: String): Reply = try {
    val request = Gson().fromJson(json, FileRequest::class.java) ?: throw IllegalArgumentException("Empty request.")
    val roots = ApplicationManager.getApplication().runReadAction(Computable {
        val folders = ProjectLevelVcsManager.getInstance(project).allVcsRoots.map { it.path } + ProjectRootManager.getInstance(project).contentRoots
        folders.filter { it.isInLocalFileSystem }.map { it.toNioPath() } + listOfNotNull(project.basePath?.let { Path.of(it) })
    })
    val path = findLocalFile(roots, request.repository.orEmpty(), request.paths.orEmpty())
    val file = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(path) ?: throw IllegalArgumentException("The IDE cannot read $path.")
    ApplicationManager.getApplication().invokeLater(
        { OpenFileDescriptor(project, file, ((request.line ?: 1) - 1).coerceAtLeast(0), 0).navigate(true) }, project.disposed,
    )
    AzureClient.message(200, path.toString())
} catch (e: IllegalArgumentException) { // includes InvalidPathException
    failed(project, e.message ?: "Could not open the file.")
} catch (e: JsonSyntaxException) {
    failed(project, "Could not open the file.")
}

/** Asks where to save the page's file. Answers with an empty message when the user cancels. */
fun saveFile(project: Project, json: String): Reply = try {
    val request = Gson().fromJson(json, FileRequest::class.java) ?: throw IllegalArgumentException("Empty request.")
    var target: Path? = null
    ApplicationManager.getApplication().invokeAndWait {
        val dialog = FileDialog(WindowManager.getInstance().getFrame(project), "Export Settings", FileDialog.SAVE)
        dialog.directory = System.getProperty("user.home")
        dialog.file = request.name
        dialog.isVisible = true // Waits for the user.
        target = dialog.file?.let { Path.of(dialog.directory.orEmpty(), it) }
    }
    target?.let { Files.writeString(it, request.text.orEmpty()) }
    AzureClient.message(200, target?.toString().orEmpty())
} catch (e: IllegalArgumentException) {
    AzureClient.message(400, e.message ?: "Could not save the file.")
} catch (e: JsonSyntaxException) {
    AzureClient.message(400, "Could not save the file.")
} catch (e: IOException) {
    AzureClient.message(400, "Could not save the file: ${e.message}")
}

private fun failed(project: Project, text: String): Reply {
    ApplicationManager.getApplication().invokeLater(
        { ToolWindowManager.getInstance(project).notifyByBalloon("Review Desk", MessageType.WARNING, StringUtil.escapeXmlEntities(text)) }, project.disposed,
    )
    return AzureClient.message(400, text)
}

/** Finds the first of [paths] (from the repository root) in the clone of [repository] that contains one of [folders]. */
fun findLocalFile(folders: List<Path>, repository: String, paths: List<String>): Path {
    val roots = folders.map { folder -> generateSequence(folder) { it.parent }.firstOrNull { Files.exists(it.resolve(".git")) } ?: folder }.distinct()
    // Many repositories have the same file names, so do not open one from a clone of another repository.
    val clones = roots.filter { root -> remoteNames(root).let { names -> names.isEmpty() || names.any { it.equals(repository, ignoreCase = true) } } }
    require(clones.isNotEmpty()) { "This project is not a clone of $repository. Open that repository in the IDE and try again." }
    val relative = paths.map { it.trimStart('/') }.filter { it.isNotEmpty() }
    require(relative.isNotEmpty()) { "No file was given." }
    for (name in relative) for (root in clones) {
        val file = root.resolve(name).normalize()
        require(file.startsWith(root)) { "Invalid file path." }
        if (Files.isRegularFile(file)) return file
    }
    throw IllegalArgumentException("${relative.first()} is not in your local copy. Check out the pull request's branch or pull the latest changes.")
}

/** Repository names in the clone's remote URLs. Empty when there is no Git configuration to read. */
private fun remoteNames(root: Path): Set<String> {
    var git = root.resolve(".git")
    if (Files.isRegularFile(git)) { // A worktree or submodule points to its Git folder; a worktree shares the main clone's configuration.
        git = root.resolve(Files.readString(git).substringAfter("gitdir:").trim()).normalize()
        val common = git.resolve("commondir")
        if (Files.isRegularFile(common)) git = git.resolve(Files.readString(common).trim()).normalize()
    }
    val config = git.resolve("config")
    if (!Files.isRegularFile(config)) return emptySet()
    return Regex("""(?m)^\s*url\s*=\s*(\S.*?)\s*$""").findAll(Files.readString(config))
        .map { it.groupValues[1].trimEnd('/').substringAfterLast('/').substringAfterLast(':').removeSuffix(".git") }
        .map { name -> runCatching { URLDecoder.decode(name.replace("+", "%2B"), Charsets.UTF_8) }.getOrDefault(name) }.toSet()
}
