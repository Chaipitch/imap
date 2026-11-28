package com.personal.dolphinnav;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.reflect.Method;
import java.util.HashMap;
import java.util.Map;

/**
 * Reads vehicle data from BYD DiLink's vendor API (android.hardware.bydauto.*) via reflection.
 * Every value is optional: if a class or method is missing on this firmware, the value is NaN
 * and the app falls back to GPS / manual input.
 */
public class CarData {

    public static final String STAT = "android.hardware.bydauto.statistic.BYDAutoStatisticDevice";
    public static final String SPEED = "android.hardware.bydauto.speed.BYDAutoSpeedDevice";

    /** Grants BYDAUTO_* permission checks on the client side (known DiLink 3 behaviour). */
    static class BydPermissionContext extends ContextWrapper {
        BydPermissionContext(Context base) { super(base); }
        private static boolean byd(String p) { return p != null && p.startsWith("android.permission.BYDAUTO_"); }
        @Override public int checkPermission(String p, int pid, int uid) {
            return byd(p) ? PackageManager.PERMISSION_GRANTED : super.checkPermission(p, pid, uid);
        }
        @Override public int checkCallingOrSelfPermission(String p) {
            return byd(p) ? PackageManager.PERMISSION_GRANTED : super.checkCallingOrSelfPermission(p);
        }
        @Override public int checkCallingPermission(String p) {
            return byd(p) ? PackageManager.PERMISSION_GRANTED : super.checkCallingPermission(p);
        }
        @Override public int checkSelfPermission(String p) {
            return byd(p) ? PackageManager.PERMISSION_GRANTED : super.checkSelfPermission(p);
        }
        @Override public void enforceCallingOrSelfPermission(String p, String m) {
            if (!byd(p)) super.enforceCallingOrSelfPermission(p, m);
        }
        @Override public void enforceCallingPermission(String p, String m) {
            if (!byd(p)) super.enforceCallingPermission(p, m);
        }
        @Override public void enforcePermission(String p, int pid, int uid, String m) {
            if (!byd(p)) super.enforcePermission(p, pid, uid, m);
        }
        @Override public Context getApplicationContext() { return this; }
    }

    private final Context ctx;
    private final Map<String, Object> devices = new HashMap<>();
    private final Map<String, String> errors = new HashMap<>();
    private final Map<String, Method> methods = new HashMap<>();

    public CarData(Context c) {
        this.ctx = new BydPermissionContext(c.getApplicationContext());
    }

    private Object device(String cls) {
        if (devices.containsKey(cls)) return devices.get(cls);
        Object dev = null;
        try {
            Class<?> c = Class.forName(cls);
            String[][] tries = {{"getInstance", "ctx"}, {"getInstance", ""}, {"self", ""}, {"self", "ctx"}};
            for (String[] t : tries) {
                try {
                    Method m = t[1].isEmpty() ? c.getMethod(t[0]) : c.getMethod(t[0], Context.class);
                    dev = t[1].isEmpty() ? m.invoke(null) : m.invoke(null, ctx);
                    if (dev != null) break;
                } catch (Throwable ignored) { }
            }
            if (dev == null) errors.put(cls, "no instance");
        } catch (Throwable e) {
            errors.put(cls, "class missing");
        }
        devices.put(cls, dev);
        return dev;
    }

    /** Returns the numeric value of a no-arg getter, or NaN. */
    public double num(String cls, String method) {
        Object dev = device(cls);
        if (dev == null) return Double.NaN;
        String key = cls + "#" + method;
        try {
            Method m = methods.get(key);
            if (m == null) {
                m = dev.getClass().getMethod(method);
                methods.put(key, m);
            }
            Object v = m.invoke(dev);
            if (v instanceof Number) {
                errors.remove(key);
                return ((Number) v).doubleValue();
            }
            errors.put(key, "not a number");
        } catch (Throwable e) {
            Throwable c = e.getCause() != null ? e.getCause() : e;
            errors.put(key, c.getClass().getSimpleName());
        }
        return Double.NaN;
    }

    private static double valid(double v, double lo, double hi) {
        return (Double.isNaN(v) || v < lo || v > hi) ? Double.NaN : v;
    }

    /** One snapshot of everything we can read. */
    public static class Snapshot {
        public double soc = Double.NaN;        // %
        public double rangeKm = Double.NaN;    // car's own range estimate
        public double odoKm = Double.NaN;      // total mileage
        public double speed = Double.NaN;      // km/h from car
        public double recentCons = Double.NaN; // kWh/100km, recent
        public double avgCons = Double.NaN;    // kWh/100km, lifetime
        public double elecKwh = Double.NaN;    // cumulative kWh consumed counter
        public long time = System.currentTimeMillis();
    }

    public synchronized Snapshot read() {
        Snapshot s = new Snapshot();
        s.soc = valid(num(STAT, "getElecPercentageValue"), 0.1, 100.5);
        s.rangeKm = valid(num(STAT, "getElecDrivingRangeValue"), 0, 1200);
        s.odoKm = valid(num(STAT, "getTotalMileageValue"), 1, 2000000);
        s.recentCons = valid(num(STAT, "getLastElecConPHMValue"), 1, 80);
        s.avgCons = valid(num(STAT, "getTotalElecConPHMValue"), 1, 80);
        s.elecKwh = valid(num(STAT, "getTotalElecConValue"), 0.01, 10000000);
        s.speed = valid(num(SPEED, "getCurrentSpeed"), 0, 260);
        return s;
    }

    public static void put(JSONObject o, String k, double v) {
        try { if (!Double.isNaN(v)) o.put(k, Math.round(v * 100.0) / 100.0); } catch (Exception ignored) { }
    }

    public static JSONObject toJson(Snapshot s) {
        JSONObject o = new JSONObject();
        put(o, "soc", s.soc);
        put(o, "rangeKm", s.rangeKm);
        put(o, "odoKm", s.odoKm);
        put(o, "carSpeed", s.speed);
        put(o, "recentCons", s.recentCons);
        put(o, "avgCons", s.avgCons);
        put(o, "elecKwh", s.elecKwh);
        try { o.put("carApi", !Double.isNaN(s.soc)); o.put("t", s.time); } catch (Exception ignored) { }
        return o;
    }

    /** Raw diagnostics shown in Settings, to see what this firmware exposes. */
    public synchronized JSONObject diag() {
        JSONObject o = new JSONObject();
        try {
            o.put("android", Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");
            o.put("model", Build.MODEL);
            o.put("firmware", sysprop("persist.sys.version"));
            String[][] all = {
                {STAT, "getElecPercentageValue"}, {STAT, "getElecDrivingRangeValue"},
                {STAT, "getTotalMileageValue"}, {STAT, "getEVMileageValue"},
                {STAT, "getLastElecConPHMValue"}, {STAT, "getTotalElecConPHMValue"},
                {STAT, "getTotalElecConValue"}, {STAT, "getDrivingTimeValue"},
                {SPEED, "getCurrentSpeed"}};
            JSONArray rows = new JSONArray();
            for (String[] a : all) {
                double v = num(a[0], a[1]);
                JSONObject r = new JSONObject();
                r.put("name", a[0].substring(a[0].lastIndexOf('.') + 1) + "." + a[1]);
                if (Double.isNaN(v)) {
                    String e = errors.get(a[0] + "#" + a[1]);
                    if (e == null) e = errors.get(a[0]);
                    r.put("error", e == null ? "n/a" : e);
                } else r.put("value", v);
                rows.put(r);
            }
            o.put("values", rows);
        } catch (Exception ignored) { }
        return o;
    }

    static String sysprop(String key) {
        try {
            Class<?> c = Class.forName("android.os.SystemProperties");
            return (String) c.getMethod("get", String.class).invoke(null, key);
        } catch (Throwable e) { return ""; }
    }
}
