package com.personal.dolphinnav;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Trip maths shared by the logger and edits made in the UI. */
public class Trips {

    static double d(JSONObject o, String k) { return o.optDouble(k, Double.NaN); }
    static boolean ok(double v) { return !Double.isNaN(v) && !Double.isInfinite(v); }

    static void put(JSONObject o, String k, double v, double scale) {
        try {
            if (ok(v)) o.put(k, Math.round(v * scale) / scale); else o.remove(k);
        } catch (Exception ignored) { }
    }

    /** Fills distKm, kwh, cons, cost, avgSpeed from the raw start/end readings. */
    static void recompute(Context c, JSONObject t) {
        double cap = Store.setting(c, "capacity", 50.25);
        double price = Store.setting(c, "priceHome", 4.5);

        double gps = d(t, "gpsKm");
        double odo = d(t, "endOdo") - d(t, "startOdo");
        double dist = gps;
        if (ok(odo) && odo >= 0 && odo < 2000 && (!ok(gps) || gps < 1 || (odo / gps > 0.5 && odo / gps < 2))) {
            // odometer counts whole km: prefer the finer GPS figure when the two agree
            dist = (ok(gps) && Math.abs(odo - gps) < 1.5) ? gps : odo;
        }
        put(t, "distKm", dist, 10);

        double kwh = Double.NaN;
        String src = "";
        double ctr = d(t, "endKwh") - d(t, "startKwh");
        if (ok(ctr) && ctr > 0 && ctr < cap * 1.3) { kwh = ctr; src = "car meter"; }
        else {
            double dsoc = d(t, "startSoc") - d(t, "endSoc");
            if (ok(dsoc)) { kwh = Math.max(0, dsoc) * cap / 100.0; src = "battery %"; }
        }
        put(t, "kwh", kwh, 100);
        try { t.put("kwhSource", src); } catch (Exception ignored) { }

        double cons = (ok(kwh) && ok(dist) && dist >= 0.5) ? kwh / dist * 100.0 : Double.NaN;
        put(t, "cons", cons, 10);
        put(t, "cost", ok(kwh) ? kwh * price : Double.NaN, 1);

        double drive = d(t, "driveMin");
        put(t, "avgSpeed", ok(dist) && ok(drive) && drive > 0.5 ? dist / (drive / 60.0) : Double.NaN, 1);
    }

    static String fmt(double v, int dec) {
        if (!ok(v)) return "–";
        return String.format(Locale.US, "%." + dec + "f", v);
    }

    static String time(long ms) {
        return new SimpleDateFormat("EEE d MMM HH:mm", Locale.US).format(new Date(ms));
    }

    /** Plain-text trip summary for Telegram. */
    static String summary(JSONObject t) {
        StringBuilder b = new StringBuilder();
        b.append("🚗 Trip finished\n");
        b.append(time(t.optLong("start"))).append(" → ")
         .append(new SimpleDateFormat("HH:mm", Locale.US).format(new Date(t.optLong("end")))).append("\n");
        b.append("Distance: ").append(fmt(d(t, "distKm"), 1)).append(" km in ")
         .append(fmt(d(t, "durMin"), 0)).append(" min\n");
        b.append("Battery: ").append(fmt(d(t, "startSoc"), 0)).append("% → ")
         .append(fmt(d(t, "endSoc"), 0)).append("%\n");
        b.append("Energy: ").append(fmt(d(t, "kwh"), 1)).append(" kWh · ")
         .append(fmt(d(t, "cons"), 1)).append(" kWh/100km\n");
        b.append("Avg speed: ").append(fmt(d(t, "avgSpeed"), 0)).append(" km/h · max ")
         .append(fmt(d(t, "maxSpeed"), 0)).append(" km/h\n");
        b.append("Cost ≈ ฿").append(fmt(d(t, "cost"), 0));
        return b.toString();
    }

    /** Totals over trips that started after {@code sinceMs}. */
    static String period(Context c, long sinceMs, String label) {
        JSONArray a = Store.list(c, "trips.json");
        double km = 0, kwh = 0, cost = 0, kmWithKwh = 0;
        int n = 0;
        for (int i = 0; i < a.length(); i++) {
            JSONObject t = a.optJSONObject(i);
            if (t == null || t.optLong("start") < sinceMs) continue;
            n++;
            double dk = d(t, "distKm"), e = d(t, "kwh");
            if (ok(dk)) km += dk;
            if (ok(e) && ok(dk)) { kwh += e; kmWithKwh += dk; }
            if (ok(d(t, "cost"))) cost += d(t, "cost");
        }
        return "📊 " + label + "\n" + n + " trips · " + fmt(km, 0) + " km\n"
            + fmt(kwh, 1) + " kWh · " + (kmWithKwh > 1 ? fmt(kwh / kmWithKwh * 100, 1) : "–") + " kWh/100km\n"
            + "Cost ≈ ฿" + fmt(cost, 0);
    }
}
