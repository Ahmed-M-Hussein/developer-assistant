package reviewdesk

import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals

class AzureClientTest {
    private val saved = mutableMapOf<String, String>()
    private val store = object : TokenStore {
        override fun get(server: String) = saved[server]
        override fun set(server: String, token: String?) { if (token == null) saved.remove(server) else saved[server] = token }
    }
    // Reaching this means the client chose a token and was about to send it.
    private val client = AzureClient(store) { throw IOException("sent") }
    private fun request(url: String) = client.handle("/_request", """{"url":"$url"}""").status

    @Test fun `token only goes to its own server`() {
        assertEquals(200, client.handle("/_connect", """{"server":"https://Azure.example/tfs/","token":"secret"}""").status)
        assertEquals(502, request("https://azure.example/tfs/Default/_apis/projects?a=1"))
        assertEquals(502, request("https://azure.example/tfs"))
        for (url in listOf("https://azure.example/other", "https://azure.example/tfs2/x", "https://evil.example/tfs/x", "https://azure.example:8443/tfs/x"))
            assertEquals(401, request(url), url)
        for (url in listOf("http://azure.example/tfs/x", "https://azure.example/tfs/../other", "https://azure.example/tfs/%2E%2e/other", "https://me@azure.example/tfs/x", "file:///tfs/x"))
            assertEquals(400, request(url), url)
    }

    @Test fun `connect needs HTTPS and a token, and forget removes it`() {
        assertEquals(400, client.handle("/_connect", """{"server":"http://azure.example","token":"x"}""").status)
        assertEquals(400, client.handle("/_connect", """{"server":"https://azure.example","token":""}""").status)
        client.handle("/_connect", """{"server":"https://azure.example","token":"x"}""")
        val kept = client.handle("/_connect", """{"server":"https://azure.example"}""")
        assertEquals(200, kept.status)
        assertEquals(false, "x\"" in kept.body.decodeToString())
        client.handle("/_forget", """{"server":"https://azure.example"}""")
        assertEquals(emptyMap(), saved)
    }

    @Test fun `bad input is reported as JSON`() {
        for (json in listOf("", "{", "[]")) {
            val reply = client.handle("/_request", json)
            assertEquals(400, reply.status, json)
            assertContains(reply.body.decodeToString(), "message")
        }
    }

    @Test fun `redirects and sign-in pages mean the token was rejected`() {
        for (status in listOf(203, 302, 401)) assertEquals(401, AzureClient.signInFailure(status)?.status)
        for (status in listOf(200, 204, 403, 404, 500)) assertEquals(null, AzureClient.signInFailure(status))
    }
}
