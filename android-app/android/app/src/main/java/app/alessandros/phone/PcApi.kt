package app.alessandros.phone

import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

class PcOffline(message: String) : IOException(message)
class PcRejected(val code: Int, message: String) : IOException(message)

/** Same rule as the app's address check: the token only ever goes to a private LAN, Tailscale or *.ts.net host. */
fun isPrivateHost(host: String): Boolean {
    val m = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$").matchEntire(host)
    if (m != null) {
        val n = m.groupValues.drop(1).map { it.toInt() }
        if (n.any { it > 255 }) return false
        val (a, b) = n
        return a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168) || (a == 100 && b in 64..127)
    }
    return Regex("^[a-z0-9-]+(\\.[a-z0-9-]+)*\\.ts\\.net$", RegexOption.IGNORE_CASE).matches(host)
}

/** Minimal client for the background worker (the WebView has its own TypeScript client). */
class PcApi(private val baseUrl: String, private val token: String) {
    init {
        require(isPrivateHost(URL(baseUrl).host)) { "Not a private address" }
    }

    fun get(path: String): JSONObject = call("GET", path, null)
    fun post(path: String, body: JSONObject): JSONObject = call("POST", path, body)

    private fun call(method: String, path: String, body: JSONObject?): JSONObject {
        val conn = URL(baseUrl + path).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 8000
            conn.readTimeout = 10000
            conn.setRequestProperty("Authorization", "Bearer $token")
            conn.setRequestProperty("Accept", "application/json")
            if (body != null) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            }
            val code = try {
                conn.responseCode
            } catch (e: IOException) {
                throw PcOffline(e.message ?: "offline")
            }
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
            if (code !in 200..299) throw PcRejected(code, text.take(200))
            return JSONObject(text)
        } catch (e: PcRejected) {
            throw e
        } catch (e: PcOffline) {
            throw e
        } catch (e: IOException) {
            throw PcOffline(e.message ?: "offline")
        } finally {
            conn.disconnect()
        }
    }
}
