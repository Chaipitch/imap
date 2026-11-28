package com.personal.dolphinnav;

import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.provider.Settings;
import android.util.Base64;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.List;

/** Now-playing info and transport controls for whatever music app is active (needs notification access). */
public class Media {
    private static MediaController current;
    private static String artKey = "", artData = "";

    static boolean hasAccess(Context c) {
        String s = Settings.Secure.getString(c.getContentResolver(), "enabled_notification_listeners");
        return s != null && s.contains(c.getPackageName());
    }

    /** Call on the main thread. */
    static JSONObject poll(Context c) {
        JSONObject o = new JSONObject();
        try {
            if (!hasAccess(c)) return o.put("access", false);
            o.put("access", true);
            MediaSessionManager msm = (MediaSessionManager) c.getSystemService(Context.MEDIA_SESSION_SERVICE);
            List<MediaController> list = msm.getActiveSessions(new ComponentName(c, MediaListener.class));
            MediaController pick = null;
            for (MediaController m : list) {
                PlaybackState st = m.getPlaybackState();
                if (st != null && st.getState() == PlaybackState.STATE_PLAYING) { pick = m; break; }
            }
            if (pick == null && !list.isEmpty()) pick = list.get(0);
            current = pick;
            if (pick == null) return o;
            MediaMetadata md = pick.getMetadata();
            PlaybackState st = pick.getPlaybackState();
            String pkg = pick.getPackageName();
            o.put("pkg", pkg);
            try {
                PackageManager pm = c.getPackageManager();
                o.put("app", String.valueOf(pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0))));
            } catch (Exception e) { o.put("app", pkg); }
            o.put("playing", st != null && st.getState() == PlaybackState.STATE_PLAYING);
            if (st != null) {
                long pos = st.getPosition();
                if (st.getState() == PlaybackState.STATE_PLAYING && st.getLastPositionUpdateTime() > 0)
                    pos += (long) ((android.os.SystemClock.elapsedRealtime() - st.getLastPositionUpdateTime()) * st.getPlaybackSpeed());
                o.put("pos", Math.max(0, pos));
            }
            if (md != null) {
                String title = md.getString(MediaMetadata.METADATA_KEY_TITLE);
                String artist = md.getString(MediaMetadata.METADATA_KEY_ARTIST);
                if (artist == null) artist = md.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST);
                o.put("title", title == null ? "" : title).put("artist", artist == null ? "" : artist)
                 .put("album", md.getString(MediaMetadata.METADATA_KEY_ALBUM) == null ? "" : md.getString(MediaMetadata.METADATA_KEY_ALBUM))
                 .put("dur", md.getLong(MediaMetadata.METADATA_KEY_DURATION));
                String key = pkg + "|" + title + "|" + artist;
                if (!key.equals(artKey)) {
                    artKey = key;
                    Bitmap b = md.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART);
                    if (b == null) b = md.getBitmap(MediaMetadata.METADATA_KEY_ART);
                    if (b == null) b = md.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON);
                    artData = b == null ? "" : jpeg(b);
                }
                o.put("art", artData);
            }
        } catch (SecurityException e) {
            try { o.put("access", false); } catch (Exception ignored) { }
        } catch (Exception ignored) { }
        return o;
    }

    private static String jpeg(Bitmap b) {
        try {
            int px = 200;
            Bitmap s = Bitmap.createScaledBitmap(b, px, px * b.getHeight() / Math.max(1, b.getWidth()), true);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            s.compress(Bitmap.CompressFormat.JPEG, 82, out);
            return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Throwable e) { return ""; }
    }

    /** cmd: toggle | play | pause | next | prev */
    static boolean command(String cmd) {
        MediaController m = current;
        if (m == null) return false;
        MediaController.TransportControls t = m.getTransportControls();
        PlaybackState st = m.getPlaybackState();
        boolean playing = st != null && st.getState() == PlaybackState.STATE_PLAYING;
        switch (cmd) {
            case "toggle": if (playing) t.pause(); else t.play(); break;
            case "play": t.play(); break;
            case "pause": t.pause(); break;
            case "next": t.skipToNext(); break;
            case "prev": t.skipToPrevious(); break;
            default: return false;
        }
        return true;
    }
}
