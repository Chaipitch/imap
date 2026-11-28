package com.personal.dolphinnav;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Minimal Telegram Bot API client (blocking: call off the main thread). */
public class Telegram {
    private final String token;

    Telegram(String token) { this.token = token == null ? "" : token.trim(); }

    boolean ready() { return token.length() > 20; }

    JSONObject call(String method, JSONObject body) throws Exception {
        URL u = new URL("https://api.telegram.org/bot" + token + "/" + method);
        HttpURLConnection c = (HttpURLConnection) u.openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(15000);
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        try (OutputStream os = c.getOutputStream()) {
            os.write(body.toString().getBytes(StandardCharsets.UTF_8));
        }
        int code = c.getResponseCode();
        InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        if (in != null) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            in.close();
        }
        c.disconnect();
        String s = new String(out.toByteArray(), StandardCharsets.UTF_8);
        return s.isEmpty() ? new JSONObject().put("ok", false).put("description", "HTTP " + code) : new JSONObject(s);
    }

    JSONObject send(String chat, String text) throws Exception {
        return call("sendMessage", new JSONObject().put("chat_id", chat).put("text", text)
            .put("disable_web_page_preview", true));
    }

    JSONObject location(String chat, double lat, double lng, int livePeriod) throws Exception {
        JSONObject b = new JSONObject().put("chat_id", chat).put("latitude", lat).put("longitude", lng);
        if (livePeriod > 0) b.put("live_period", livePeriod);
        return call("sendLocation", b);
    }

    JSONObject editLive(String chat, long msgId, double lat, double lng, double heading) throws Exception {
        JSONObject b = new JSONObject().put("chat_id", chat).put("message_id", msgId)
            .put("latitude", lat).put("longitude", lng);
        if (heading >= 1 && heading <= 360) b.put("heading", (int) heading);
        return call("editMessageLiveLocation", b);
    }

    JSONObject stopLive(String chat, long msgId) throws Exception {
        return call("stopMessageLiveLocation", new JSONObject().put("chat_id", chat).put("message_id", msgId));
    }

    JSONObject updates(long offset) throws Exception {
        return call("getUpdates", new JSONObject().put("offset", offset).put("timeout", 0)
            .put("allowed_updates", new org.json.JSONArray().put("message")));
    }
}
