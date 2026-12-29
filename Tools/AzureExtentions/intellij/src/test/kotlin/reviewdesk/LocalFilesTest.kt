package reviewdesk

import java.nio.file.Files
import java.nio.file.Path
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class LocalFilesTest {
    private val temp = Files.createTempDirectory("review-desk").toRealPath()
    private fun write(path: String, text: String = ""): Path =
        temp.resolve(path).also { Files.createDirectories(it.parent); Files.writeString(it, text) }
    private fun clone(name: String, url: String) = write("$name/.git/config", "[remote \"origin\"]\n\turl = $url\n").parent.parent

    @Test fun `finds the file from a folder inside the right clone`() {
        val other = clone("other", "https://azure.example/tfs/D/M/_git/other")
        write("other/README.md")
        val app = clone("app", "https://azure.example/tfs/D/M/_git/Mobile%20App")
        val readme = write("app/README.md")
        val old = write("app/src/Old.kt")
        val folders = listOf(other, app.resolve("src"))
        assertEquals(readme, findLocalFile(folders, "mobile app", listOf("/README.md")))
        assertEquals(old, findLocalFile(folders, "Mobile App", listOf("/src/New.kt", "/src/Old.kt")))
        assertContains(assertFailsWith<IllegalArgumentException> { findLocalFile(folders, "Mobile App", listOf("/src/New.kt")) }.message!!, "not in your local copy")
        assertContains(assertFailsWith<IllegalArgumentException> { findLocalFile(folders, "third", listOf("/README.md")) }.message!!, "not a clone")
    }

    @Test fun `reads SSH remotes and worktrees, and allows folders without Git`() {
        clone("main", "git@ssh.dev.azure.com:v3/org/project/app")
        write("main/.git/worktrees/w/commondir", "../..")
        write("w/.git", "gitdir: ${temp.resolve("main/.git/worktrees/w")}\n")
        val file = write("w/a.txt")
        assertEquals(file, findLocalFile(listOf(temp.resolve("w")), "app", listOf("a.txt")))
        assertFailsWith<IllegalArgumentException> { findLocalFile(listOf(temp.resolve("w")), "else", listOf("a.txt")) }
        val plain = write("plain/b.txt")
        assertEquals(plain, findLocalFile(listOf(plain.parent), "anything", listOf("/b.txt")))
    }

    @Test fun `does not leave the clone`() {
        val app = clone("app", "https://azure.example/_git/app")
        write("secret.txt")
        assertFailsWith<IllegalArgumentException> { findLocalFile(listOf(app), "app", listOf("../secret.txt")) }
        assertFailsWith<IllegalArgumentException> { findLocalFile(listOf(app), "app", listOf("/src")) }
    }
}
