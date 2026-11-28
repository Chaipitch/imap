package com.personal.dolphinnav;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Foreground service: polls the car + GPS every few seconds, detects trips automatically,
 * saves them, and talks to Telegram so the owner can follow along on their phone.
 */
public class TripService extends Service {

    static final long TICK_MS = 5000;
    static final long STOP_MS = 5 * 60 * 1000;      // parked this long = trip over
    static final long STALE_MS = 10 * 60 * 1000;    // saved trip older than this on restart = finished
    static final double MOVING_KMH = 4;

    static volatile JSONObject latest = new JSONObject();
    static volatile boolean running = false;
    static volatile String tgStatus = "";

    private CarData car;
    private HandlerThread thread;
    private Handler h;
    private final ExecutorService net = Executors.newSingleThreadExecutor();
    private PowerManager.WakeLock wake;
    private LocationManager lm;
    private volatile Location loc;

    private JSONObject cur;           // trip in progress
    private long lastMove, lastSave, lastNotify, lastPoll, lastLive;
    private double lastOdo = Double.NaN;
    private double ptLat = Double.NaN, ptLng = Double.NaN;
    private double stillSoc = Double.NaN;
    private boolean charging, warned20, warned10, targetSent;
    private long tgOffset = 0, liveMsg = 0;
    private Notification.Builder nb;

    static void start(Context c) {
        Intent i = new Intent(c, TripService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                Context.class.getMethod("startForegroundService", Intent.class).invoke(c, i);
            } else c.startService(i);
        } catch (Throwable e) {
            try { c.startService(i); } catch (Throwable ignored) { }
        }
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public void onCreate() {
        super.onCreate();
        running = true;
        car = new CarData(this);
        startForeground(1, buildNotification("Starting…"));
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "dolphinnav:trip");
        wake.setReferenceCounted(false);
        wake.acquire();
        thread = new HandlerThread("trip");
        thread.start();
        h = new Handler(thread.getLooper());
        h.post(new Runnable() { @Override public void run() { restore(); } });
        h.post(tick);
    }

    @Override public int onStartCommand(Intent i, int f, int id) { return START_STICKY; }

    @Override public void onDestroy() {
        running = false;
        if (h != null) h.removeCallbacksAndMessages(null);
        saveCurrent();
        try { if (lm != null) lm.removeUpdates(listener); } catch (Throwable ignored) { }
        if (wake != null && wake.isHeld()) wake.release();
        if (thread != null) thread.quitSafely();
        net.shutdown();
        super.onDestroy();
    }

    // ---------------- notification ----------------

    private Notification buildNotification(String text) {
        if (nb == null) {
            try {
                if (Build.VERSION.SDK_INT >= 26) {
                    NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                    Class<?> chC = Class.forName("android.app.NotificationChannel");
                    Object ch = chC.getConstructor(String.class, CharSequence.class, int.class)
                        .newInstance("trip", "Trip logger", 2);
                    NotificationManager.class.getMethod("createNotificationChannel", chC).invoke(nm, ch);
                    nb = Notification.Builder.class.getConstructor(Context.class, String.class)
                        .newInstance(this, "trip");
                } else nb = new Notification.Builder(this);
            } catch (Throwable e) {
                nb = new Notification.Builder(this);
            }
            Intent open = new Intent(this, MainActivity.class);
            nb.setSmallIcon(android.R.drawable.ic_menu_mylocation)
              .setContentTitle("Dolphin Nav")
              .setOngoing(true)
              .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT));
        }
        nb.setContentText(text);
        return nb.build();
    }

    private void notifyText(String text) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        nm.notify(1, buildNotification(text));
    }

    // ---------------- location ----------------

    private final LocationListener listener = new LocationListener() {
        @Override public void onLocationChanged(Location l) {
            Location old = loc;
            if (old == null || LocationManager.GPS_PROVIDER.equals(l.getProvider())
                || l.getTime() - old.getTime() > 20000 || l.getAccuracy() < old.getAccuracy()) loc = l;
        }
        @Override public void onStatusChanged(String p, int s, Bundle b) { }
        @Override public void onProviderEnabled(String p) { }
        @Override public void onProviderDisabled(String p) { }
    };

    private boolean locStarted = false;

    private void ensureLocation() {
        if (locStarted) return;
        try {
            if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) != 0) return;
            lm = (LocationManager) getSystemService(LOCATION_SERVICE);
            for (String p : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
                try {
                    if (lm.getAllProviders().contains(p)) {
                        lm.requestLocationUpdates(p, 2000, 0, listener, thread.getLooper());
                        Location last = lm.getLastKnownLocation(p);
                        if (last != null && loc == null) loc = last;
                    }
                } catch (Throwable ignored) { }
            }
            locStarted = true;
        } catch (Throwable ignored) { }
    }

    // ---------------- main loop ----------------

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            try { step(); } catch (Throwable e) { tgStatus = "Logger error: " + e; }
            h.postDelayed(this, TICK_MS);
        }
    };

    private static boolean ok(double v) { return !Double.isNaN(v) && !Double.isInfinite(v); }

    private void step() {
        ensureLocation();
        long now = System.currentTimeMillis();
        CarData.Snapshot s = car.read();
        Location L = loc;
        boolean fresh = L != null && now - L.getTime() < 30000;
        double gpsSpeed = fresh && L.hasSpeed() ? L.getSpeed() * 3.6 : Double.NaN;
        double speed = ok(s.speed) ? s.speed : gpsSpeed;
        boolean odoMoved = ok(s.odoKm) && ok(lastOdo) && s.odoKm > lastOdo;
        if (ok(s.odoKm)) lastOdo = s.odoKm;
        boolean moving = (ok(speed) && speed > MOVING_KMH) || odoMoved;

        if (cur == null) {
            if (moving) startTrip(s, L, now);
            else watchParked(s);
        } else {
            updateTrip(s, fresh ? L : null, speed, moving, now);
        }
        alerts(s);

        // publish telemetry for the UI
        JSONObject o = CarData.toJson(s);
        try {
            if (L != null) {
                o.put("lat", L.getLatitude()).put("lng", L.getLongitude())
                 .put("acc", Math.round(L.getAccuracy())).put("gpsAge", (now - L.getTime()) / 1000);
                if (L.hasBearing()) o.put("heading", Math.round(L.getBearing()));
            }
            CarData.put(o, "gpsSpeed", gpsSpeed);
            CarData.put(o, "speed", speed);
            o.put("moving", moving).put("charging", charging).put("logger", true);
            if (cur != null) {
                JSONObject t = new JSONObject();
                t.put("start", cur.optLong("start"));
                CarData.put(t, "km", cur.optDouble("gpsKm"));
                CarData.put(t, "startSoc", cur.optDouble("startSoc"));
                CarData.put(t, "startOdo", cur.optDouble("startOdo"));
                o.put("trip", t);
            }
            if (!tgStatus.isEmpty()) o.put("tg", tgStatus);
        } catch (Exception ignored) { }
        latest = o;

        if (now - lastNotify > 30000) {
            lastNotify = now;
            String socTxt = ok(s.soc) ? Math.round(s.soc) + "%" : "battery n/a";
            notifyText(cur != null ? "Trip in progress · " + socTxt : "Parked · " + socTxt);
        }
        telegramTasks(now);
    }

    // ---------------- trips ----------------

    private void startTrip(CarData.Snapshot s, Location L, long now) {
        cur = new JSONObject();
        try {
            cur.put("id", String.valueOf(now)).put("start", now).put("end", now)
               .put("gpsKm", 0.0).put("maxSpeed", 0.0).put("driveMs", 0L).put("path", new JSONArray());
            CarData.put(cur, "startSoc", s.soc);
            CarData.put(cur, "startOdo", s.odoKm);
            CarData.put(cur, "startKwh", s.elecKwh);
            if (L != null) {
                cur.put("startLat", L.getLatitude()).put("startLng", L.getLongitude());
                ptLat = L.getLatitude(); ptLng = L.getLongitude();
                cur.getJSONArray("path").put(new JSONArray().put(r5(ptLat)).put(r5(ptLng)));
            } else { ptLat = Double.NaN; ptLng = Double.NaN; }
        } catch (Exception ignored) { }
        lastMove = now;
        charging = false;
        stillSoc = Double.NaN;
        detectChargeBetweenTrips(s, now);
        final double lat = L != null ? L.getLatitude() : Double.NaN, lng = L != null ? L.getLongitude() : Double.NaN;
        if (flag("tgLive", true) && ok(lat)) net.execute(new Runnable() { @Override public void run() { startLive(lat, lng); } });
    }

    private static double r5(double v) { return Math.round(v * 1e5) / 1e5; }

    private void updateTrip(CarData.Snapshot s, Location L, double speed, boolean moving, long now) {
        try {
            if (L != null && L.getAccuracy() < 60) {
                double lat = L.getLatitude(), lng = L.getLongitude();
                if (!ok(ptLat)) {
                    ptLat = lat; ptLng = lng;
                    cur.put("startLat", lat).put("startLng", lng);
                } else {
                    float[] dist = new float[1];
                    Location.distanceBetween(ptLat, ptLng, lat, lng, dist);
                    if (dist[0] > 60 && dist[0] < 3000) {
                        cur.put("gpsKm", cur.optDouble("gpsKm", 0) + dist[0] / 1000.0);
                        cur.getJSONArray("path").put(new JSONArray().put(r5(lat)).put(r5(lng)));
                        ptLat = lat; ptLng = lng;
                    }
                }
                cur.put("endLat", lat).put("endLng", lng);
            }
            if (ok(speed) && speed > cur.optDouble("maxSpeed", 0)) cur.put("maxSpeed", Math.round(speed));
            if (moving) {
                lastMove = now;
                cur.put("driveMs", cur.optLong("driveMs") + TICK_MS);
                cur.put("end", now);
            }
            if (ok(s.soc)) cur.put("endSoc", s.soc);
            if (ok(s.odoKm)) cur.put("endOdo", s.odoKm);
            if (ok(s.elecKwh)) cur.put("endKwh", s.elecKwh);
            if (ok(s.recentCons)) cur.put("carCons", s.recentCons);
            if (!cur.has("startSoc") && ok(s.soc)) cur.put("startSoc", s.soc);
            if (!cur.has("startOdo") && ok(s.odoKm)) cur.put("startOdo", s.odoKm);
            if (!cur.has("startKwh") && ok(s.elecKwh)) cur.put("startKwh", s.elecKwh);
        } catch (Exception ignored) { }

        if (!moving && now - lastMove > STOP_MS) finishTrip();
        else if (now - lastSave > 30000) saveCurrent();
    }

    private void saveCurrent() {
        lastSave = System.currentTimeMillis();
        if (cur != null) Store.write(this, "current.json", cur.toString());
    }

    private void restore() {
        try {
            String raw = Store.read(this, "current.json", "");
            if (raw.isEmpty()) return;
            cur = new JSONObject(raw);
            long end = cur.optLong("end");
            if (System.currentTimeMillis() - end > STALE_MS) finishTrip();
            else {
                lastMove = end;
                JSONArray p = cur.optJSONArray("path");
                if (p != null && p.length() > 0) {
                    JSONArray last = p.getJSONArray(p.length() - 1);
                    ptLat = last.getDouble(0); ptLng = last.getDouble(1);
                }
            }
        } catch (Exception e) {
            cur = null;
            Store.delete(this, "current.json");
        }
    }

    private void finishTrip() {
        JSONObject t = cur;
        cur = null;
        Store.delete(this, "current.json");
        if (t == null) return;
        try {
            long start = t.optLong("start"), end = t.optLong("end");
            t.put("durMin", Math.round((end - start) / 6000.0) / 10.0);
            t.put("driveMin", Math.round(t.optLong("driveMs") / 6000.0) / 10.0);
            t.remove("driveMs");
            JSONArray p = t.optJSONArray("path");
            if (p != null && p.length() > 600) {
                JSONArray q = new JSONArray();
                double step = p.length() / 600.0;
                for (double i = 0; i < p.length(); i += step) q.put(p.get((int) i));
                q.put(p.get(p.length() - 1));
                t.put("path", q);
            }
            Trips.recompute(this, t);
        } catch (Exception ignored) { }
        double km = t.optDouble("distKm", 0);
        stillSoc = t.optDouble("endSoc", Double.NaN);
        if (km < 0.3) { stopLive(); return; }
        Store.append(this, "trips.json", t, 2000);
        final String msg = Trips.summary(t);
        net.execute(new Runnable() { @Override public void run() {
            stopLiveNow();
            if (flag("tgTrips", true)) tg(msg);
        } });
    }

    /** If the battery is higher now than at the end of the last trip, the car was charged in between. */
    private void detectChargeBetweenTrips(CarData.Snapshot s, long now) {
        if (!ok(s.soc)) return;
        JSONArray trips = Store.list(this, "trips.json");
        if (trips.length() == 0) return;
        JSONObject last = trips.optJSONObject(trips.length() - 1);
        if (last == null) return;
        double endSoc = last.optDouble("endSoc", Double.NaN);
        if (!ok(endSoc) || s.soc - endSoc < 2) return;
        double cap = Store.setting(this, "capacity", 50.25);
        JSONObject c = new JSONObject();
        try {
            c.put("id", "c" + now).put("from", last.optLong("end")).put("to", now)
             .put("startSoc", endSoc).put("endSoc", s.soc)
             .put("kwh", Math.round((s.soc - endSoc) * cap) / 100.0);
            if (last.has("endLat")) c.put("lat", last.optDouble("endLat")).put("lng", last.optDouble("endLng"));
        } catch (Exception ignored) { }
        Store.append(this, "charges.json", c, 1000);
    }

    /** While parked with the screen on: notice charging and tell the phone when the target is hit. */
    private void watchParked(CarData.Snapshot s) {
        if (!ok(s.soc)) return;
        if (!ok(stillSoc) || s.soc < stillSoc) stillSoc = s.soc;
        charging = s.soc >= stillSoc + 1;
        double target = Store.setting(this, "chargeAlert", 80);
        if (charging && s.soc >= target && !targetSent) {
            targetSent = true;
            final String m = "🔌 Battery reached " + Math.round(s.soc) + "% (target " + Math.round(target) + "%)";
            if (flag("tgAlerts", true)) net.execute(new Runnable() { @Override public void run() { tg(m); } });
        }
        if (s.soc < target - 3) targetSent = false;
    }

    private void alerts(CarData.Snapshot s) {
        if (!ok(s.soc) || !flag("tgAlerts", true)) return;
        String range = ok(s.rangeKm) ? " · range ≈ " + Math.round(s.rangeKm) + " km" : "";
        if (s.soc <= 10 && !warned10) {
            warned10 = true; warned20 = true;
            final String m = "🪫 Battery very low: " + Math.round(s.soc) + "%" + range;
            net.execute(new Runnable() { @Override public void run() { tg(m); } });
        } else if (s.soc <= 20 && !warned20) {
            warned20 = true;
            final String m = "🔋 Battery low: " + Math.round(s.soc) + "%" + range;
            net.execute(new Runnable() { @Override public void run() { tg(m); } });
        }
        if (s.soc > 25) { warned20 = false; warned10 = false; }
    }

    // ---------------- telegram ----------------

    private boolean flag(String k, boolean def) { return Store.settings(this).optBoolean(k, def); }
    private String chat() { return Store.settings(this).optString("tgChat", ""); }
    private Telegram bot() { return new Telegram(Store.settings(this).optString("tgToken", "")); }

    private void tg(String text) {
        Telegram b = bot();
        String chat = chat();
        if (!b.ready() || chat.isEmpty()) return;
        try {
            JSONObject r = b.send(chat, text);
            tgStatus = r.optBoolean("ok") ? "" : "Telegram: " + r.optString("description");
        } catch (Exception e) { tgStatus = "Telegram offline"; }
    }

    private void startLive(double lat, double lng) {
        Telegram b = bot();
        String chat = chat();
        if (!b.ready() || chat.isEmpty()) return;
        try {
            stopLiveNow();
            JSONObject r = b.location(chat, lat, lng, 8 * 3600);
            if (r.optBoolean("ok")) liveMsg = r.getJSONObject("result").getLong("message_id");
        } catch (Exception ignored) { }
    }

    private void stopLive() { net.execute(new Runnable() { @Override public void run() { stopLiveNow(); } }); }

    private void stopLiveNow() {
        if (liveMsg == 0) return;
        try { bot().stopLive(chat(), liveMsg); } catch (Exception ignored) { }
        liveMsg = 0;
    }

    private void telegramTasks(long now) {
        if (now - lastPoll > 15000) {
            lastPoll = now;
            net.execute(new Runnable() { @Override public void run() { poll(); } });
        }
        if (liveMsg != 0 && now - lastLive > 30000) {
            lastLive = now;
            final JSONObject o = latest;
            if (o.has("lat")) net.execute(new Runnable() { @Override public void run() {
                try {
                    JSONObject r = bot().editLive(chat(), liveMsg, o.optDouble("lat"), o.optDouble("lng"), o.optDouble("heading", 0));
                    String d = r.optString("description", "");
                    if (!r.optBoolean("ok") && !d.contains("not modified")) liveMsg = 0;
                } catch (Exception ignored) { }
            } });
        }
    }

    private void poll() {
        Telegram b = bot();
        if (!b.ready()) return;
        try {
            JSONObject r = b.updates(tgOffset);
            if (!r.optBoolean("ok")) { tgStatus = "Telegram: " + r.optString("description"); return; }
            tgStatus = "";
            JSONArray res = r.optJSONArray("result");
            if (res == null) return;
            for (int i = 0; i < res.length(); i++) {
                JSONObject u = res.getJSONObject(i);
                tgOffset = Math.max(tgOffset, u.getLong("update_id") + 1);
                JSONObject m = u.optJSONObject("message");
                if (m == null) continue;
                String from = String.valueOf(m.getJSONObject("chat").getLong("id"));
                String text = m.optString("text", "").trim().toLowerCase(Locale.US);
                String chat = chat();
                if (chat.isEmpty() && text.startsWith("/start")) {
                    JSONObject st = Store.settings(this);
                    st.put("tgChat", from);
                    Store.saveSettings(this, st);
                    b.send(from, "✅ Paired with your Dolphin. Try /status, /where, /trips, /today, /week, /month, /live, /stop");
                    continue;
                }
                if (!from.equals(chat)) continue;   // ignore everyone else
                handle(b, chat, text);
            }
        } catch (Exception e) { tgStatus = "Telegram offline"; }
    }

    private void handle(Telegram b, String chat, String text) throws Exception {
        JSONObject o = latest;
        String cmd = text.split("[ @]")[0];
        switch (cmd) {
            case "/status": {
                StringBuilder sb = new StringBuilder("🐬 Dolphin status\n");
                sb.append("Battery: ").append(o.has("soc") ? Math.round(o.optDouble("soc")) + "%" : "n/a");
                if (o.has("rangeKm")) sb.append(" · range ≈ ").append(Math.round(o.optDouble("rangeKm"))).append(" km");
                sb.append("\n");
                if (o.has("odoKm")) sb.append("Odometer: ").append(Math.round(o.optDouble("odoKm"))).append(" km\n");
                if (o.has("recentCons")) sb.append("Recent use: ").append(o.optDouble("recentCons")).append(" kWh/100km\n");
                JSONObject t = o.optJSONObject("trip");
                if (t != null) sb.append("Driving · ").append(Trips.fmt(o.optDouble("speed"), 0)).append(" km/h · trip ")
                    .append(Trips.fmt(t.optDouble("km"), 1)).append(" km\n");
                else sb.append(o.optBoolean("charging") ? "Parked · charging\n" : "Parked\n");
                if (o.has("lat")) sb.append("https://maps.google.com/?q=").append(o.optDouble("lat")).append(",").append(o.optDouble("lng"));
                b.send(chat, sb.toString());
                break;
            }
            case "/where":
                if (o.has("lat")) b.location(chat, o.optDouble("lat"), o.optDouble("lng"), 0);
                else b.send(chat, "No GPS fix yet.");
                break;
            case "/trips": {
                JSONArray a = Store.list(this, "trips.json");
                StringBuilder sb = new StringBuilder("Last trips\n");
                for (int i = a.length() - 1, n = 0; i >= 0 && n < 5; i--, n++) {
                    JSONObject t = a.getJSONObject(i);
                    sb.append("• ").append(Trips.time(t.optLong("start"))).append(" — ")
                      .append(Trips.fmt(t.optDouble("distKm"), 1)).append(" km, ")
                      .append(Trips.fmt(t.optDouble("kwh"), 1)).append(" kWh, ")
                      .append(Trips.fmt(t.optDouble("cons"), 1)).append(" kWh/100km\n");
                }
                if (a.length() == 0) sb.append("No trips yet.");
                b.send(chat, sb.toString());
                break;
            }
            case "/today": b.send(chat, Trips.period(this, startOf(Calendar.DAY_OF_MONTH), "Today")); break;
            case "/week": b.send(chat, Trips.period(this, startOf(Calendar.WEEK_OF_YEAR), "This week")); break;
            case "/month": b.send(chat, Trips.period(this, startOf(Calendar.MONTH), "This month")); break;
            case "/live":
                if (o.has("lat")) startLive(o.optDouble("lat"), o.optDouble("lng"));
                else b.send(chat, "No GPS fix yet.");
                break;
            case "/stop": stopLiveNow(); b.send(chat, "Live location stopped."); break;
            default:
                b.send(chat, "Commands: /status /where /trips /today /week /month /live /stop");
        }
    }

    private static long startOf(int field) {
        Calendar c = Calendar.getInstance();
        c.set(Calendar.HOUR_OF_DAY, 0); c.set(Calendar.MINUTE, 0); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0);
        if (field == Calendar.WEEK_OF_YEAR) { c.setFirstDayOfWeek(Calendar.MONDAY); c.set(Calendar.DAY_OF_WEEK, Calendar.MONDAY); }
        if (field == Calendar.MONTH) c.set(Calendar.DAY_OF_MONTH, 1);
        return c.getTimeInMillis();
    }

    /** Called by the UI's "Test" button. */
    static String testTelegram(Context c) {
        JSONObject st = Store.settings(c);
        Telegram b = new Telegram(st.optString("tgToken", ""));
        if (!b.ready()) return "Enter your bot token first.";
        String chat = st.optString("tgChat", "");
        if (chat.isEmpty()) return "Token saved. Now open your bot in Telegram on your phone and send /start — it pairs within 15 s.";
        try {
            JSONObject r = b.send(chat, "✅ Test from your Dolphin. Send /status any time.");
            return r.optBoolean("ok") ? "Sent! Check Telegram on your phone." : "Telegram said: " + r.optString("description");
        } catch (Exception e) {
            return "Could not reach Telegram (" + e.getClass().getSimpleName() + ")";
        }
    }
}
