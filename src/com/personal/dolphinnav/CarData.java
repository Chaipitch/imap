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

    // ---------------- configurable reads (turn signals, gear) + deep scan ----------------

    /**
     * Reads a value from a spec "fully.qualified.Class#method" or "fully.qualified.Class#method:ARG"
     * (ARG = int passed to method(int)). Returns NaN if anything fails; booleans read as 0/1.
     */
    public synchronized double spec(String spec) {
        if (spec == null || spec.indexOf('#') < 0) return Double.NaN;
        String cls = spec.substring(0, spec.indexOf('#')), rest = spec.substring(spec.indexOf('#') + 1).trim();
        Object dev = device(cls.trim());
        if (dev == null) return Double.NaN;
        try {
            Object v;
            int colon = rest.indexOf(':');
            if (colon > 0) {
                int arg = Integer.parseInt(rest.substring(colon + 1).trim());
                String name = rest.substring(0, colon).trim(), key = cls + "#" + name + "(int)";
                Method m = methods.get(key);
                if (m == null) { m = dev.getClass().getMethod(name, int.class); methods.put(key, m); }
                v = m.invoke(dev, arg);
            } else {
                String key = cls + "#" + rest;
                Method m = methods.get(key);
                if (m == null) { m = dev.getClass().getMethod(rest); methods.put(key, m); }
                v = m.invoke(dev);
            }
            if (v instanceof Number) return ((Number) v).doubleValue();
            if (v instanceof Boolean) return ((Boolean) v) ? 1 : 0;
        } catch (Throwable ignored) { }
        return Double.NaN;
    }

    /** Guessed BYD device classes. Names are unverified; the scan shows which exist on this firmware. */
    static final String[] SCAN = {
        "statistic.BYDAutoStatisticDevice", "speed.BYDAutoSpeedDevice", "light.BYDAutoLightDevice",
        "bodywork.BYDAutoBodyworkDevice", "gearbox.BYDAutoGearboxDevice", "radar.BYDAutoRadarDevice",
        "panorama.BYDAutoPanoramaDevice", "instrument.BYDAutoInstrumentDevice", "energy.BYDAutoEnergyDevice",
        "charging.BYDAutoChargingDevice", "ac.BYDAutoAcDevice", "engine.BYDAutoEngineDevice",
        "safetybelt.BYDAutoSafetyBeltDevice", "adas.BYDAutoAdasDevice", "sensor.BYDAutoSensorDevice"};

    private static boolean readOnlyName(String n) {
        String l = n.toLowerCase(java.util.Locale.US);
        if (!(l.startsWith("get") || l.startsWith("is"))) return false;
        return !(l.contains("set") || l.contains("start") || l.contains("open") || l.contains("send") || l.contains("register")
            || l.contains("instance") || l.contains("listener") || l.equals("getclass"));
    }

    /**
     * For each class that exists: values of its no-arg getters, names of its getX(int) methods and its int constants.
     * Read-only: only methods named get or is are called (setters are never touched).
     */
    public synchronized JSONObject scan() {
        JSONObject out = new JSONObject();
        JSONArray arr = new JSONArray();
        for (String short_ : SCAN) {
            String cls = "android.hardware.bydauto." + short_;
            JSONObject c = new JSONObject();
            try {
                c.put("name", cls);
                Class<?> k;
                try { k = Class.forName(cls); } catch (Throwable e) { c.put("found", false); arr.put(c); continue; }
                c.put("found", true);
                Object dev = device(cls);
                if (dev == null) c.put("error", "no instance");
                JSONArray vals = new JSONArray(), intMethods = new JSONArray();
                Method[] ms = k.getMethods();
                java.util.Arrays.sort(ms, new java.util.Comparator<Method>() {
                    @Override public int compare(Method a, Method b) { return a.getName().compareTo(b.getName()); }
                });
                int n = 0;
                for (Method m : ms) {
                    if (java.lang.reflect.Modifier.isStatic(m.getModifiers()) || !readOnlyName(m.getName())) continue;
                    Class<?> r = m.getReturnType();
                    boolean simple = r.isPrimitive() && r != void.class;
                    if (!simple) continue;
                    Class<?>[] pt = m.getParameterTypes();
                    if (pt.length == 1 && pt[0] == int.class) { intMethods.put(m.getName()); continue; }
                    if (pt.length != 0 || dev == null || n++ > 120) continue;
                    JSONObject row = new JSONObject().put("m", m.getName());
                    try {
                        Object v = m.invoke(dev);
                        if (v instanceof Boolean) row.put("v", ((Boolean) v) ? 1 : 0);
                        else row.put("v", v);
                    } catch (Throwable e) {
                        Throwable t = e.getCause() != null ? e.getCause() : e;
                        row.put("e", t.getClass().getSimpleName());
                    }
                    vals.put(row);
                }
                c.put("values", vals).put("intMethods", intMethods);
                JSONObject consts = new JSONObject();
                int nc = 0;
                for (java.lang.reflect.Field f : k.getFields()) {
                    int mod = f.getModifiers();
                    if (java.lang.reflect.Modifier.isStatic(mod) && f.getType() == int.class && nc++ < 250) {
                        try { consts.put(f.getName(), f.getInt(null)); } catch (Throwable ignored) { }
                    }
                }
                c.put("constants", consts);
            } catch (Exception ignored) { }
            arr.put(c);
        }
        try { out.put("classes", arr); } catch (Exception ignored) { }
        return out;
    }

    static String sysprop(String key) {
        try {
            Class<?> c = Class.forName("android.os.SystemProperties");
            return (String) c.getMethod("get", String.class).invoke(null, key);
        } catch (Throwable e) { return ""; }
    }
}
