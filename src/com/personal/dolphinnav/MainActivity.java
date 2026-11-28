package com.personal.dolphinnav;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.util.Base64;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.Iterator;
import java.util.List;

/** Full-screen WebView that hosts the map UI (assets/index.html) and bridges it to the service. */
public class MainActivity extends Activity {

    private WebView web;
    private final Handler ui = new Handler(Looper.getMainLooper());

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        immersive();

        web = new WebView(this);
        web.setBackgroundColor(0xFF0B0F14);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);   // fetch() to Photon/OSRM/Overpass from file://
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " DolphinNav/1.0");
        WebView.setWebContentsDebuggingEnabled(true);  // personal app: chrome://inspect over ADB

        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) {
                if (url.startsWith("file:")) return false;
                openExternal(url);
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
                cb.invoke(origin, true, false);
            }
            @Override public boolean onConsoleMessage(ConsoleMessage m) {
                android.util.Log.d("DolphinNav", m.message() + " @" + m.sourceId() + ":" + m.lineNumber());
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "Android");
        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");

        askLocation();
        TripService.start(this);
    }

    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) immersive();
    }

    private void askLocation() {
        if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{
                android.Manifest.permission.ACCESS_FINE_LOCATION,
                android.Manifest.permission.ACCESS_COARSE_LOCATION}, 7);
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        // TripService retries location every tick, so nothing to do except restart it if it died.
        TripService.start(this);
    }

    @Override protected void onResume() {
        super.onResume();
        if (!TripService.running) TripService.start(this);
        js("window.onAppResume && window.onAppResume()");
    }

    /** Home button pressed while we are the Home screen: go back to the plain map. */
    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (i != null && i.hasCategory(Intent.CATEGORY_HOME)) js("window.onHomePressed && window.onHomePressed()");
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("window.onBack ? String(window.onBack()) : 'false'", new android.webkit.ValueCallback<String>() {
            @Override public void onReceiveValue(String v) {
                if (!"\"true\"".equals(v) && !"true".equals(v)) moveTaskToBack(true);
            }
        });
    }

    @Override protected void onDestroy() {
        if (web != null) { web.removeJavascriptInterface("Android"); web.destroy(); }
        super.onDestroy();
    }

    private void js(final String code) {
        ui.post(new Runnable() { @Override public void run() { if (web != null) web.evaluateJavascript(code, null); } });
    }

    private boolean start(Intent i) {
        try {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            return true;
        } catch (ActivityNotFoundException e) {
            return false;
        } catch (Throwable e) {
            return false;
        }
    }

    private void openExternal(String url) {
        if (!start(new Intent(Intent.ACTION_VIEW, Uri.parse(url))))
            Toast.makeText(this, "No app can open this link", Toast.LENGTH_SHORT).show();
    }

    // ---------------- launcher helpers ----------------

    private static String appsCache;

    private String iconData(Drawable d) {
        try {
            int px = 96;
            Bitmap b = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(b);
            d.setBounds(0, 0, px, px);
            d.draw(c);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            b.compress(Bitmap.CompressFormat.PNG, 100, out);
            b.recycle();
            return "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Throwable e) { return ""; }
    }

    private String listApps(boolean refresh) {
        if (appsCache != null && !refresh) return appsCache;
        JSONArray a = new JSONArray();
        try {
            PackageManager pm = getPackageManager();
            Intent q = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> list = pm.queryIntentActivities(q, 0);
            for (ResolveInfo r : list) {
                String pkg = r.activityInfo.packageName;
                if (pkg.equals(getPackageName())) continue;
                a.put(new JSONObject().put("pkg", pkg).put("cls", r.activityInfo.name)
                    .put("label", String.valueOf(r.loadLabel(pm))).put("icon", iconData(r.loadIcon(pm))));
            }
        } catch (Throwable ignored) { }
        appsCache = a.toString();
        return appsCache;
    }

    /** Other installed Home apps (the stock BYD launcher), excluding us. */
    private ResolveInfo otherHome() {
        Intent q = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
        for (ResolveInfo r : getPackageManager().queryIntentActivities(q, 0)) {
            String pkg = r.activityInfo.packageName;
            if (!pkg.equals(getPackageName()) && !pkg.equals("com.android.settings")
                && !r.activityInfo.name.contains("FallbackHome")) return r;
        }
        return null;
    }

    private boolean isDefaultHome() {
        try {
            Intent q = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
            ResolveInfo r = getPackageManager().resolveActivity(q, PackageManager.MATCH_DEFAULT_ONLY);
            return r != null && r.activityInfo != null && getPackageName().equals(r.activityInfo.packageName);
        } catch (Throwable e) { return false; }
    }

    /** Methods callable from JS as window.Android.*. They run on a WebView background thread. */
    class Bridge {
        @JavascriptInterface public String telemetry() { return TripService.latest.toString(); }

        @JavascriptInterface public String getSettings() { return Store.settings(MainActivity.this).toString(); }

        /** Merges the given keys into settings.json (so keys the service writes, like tgChat, survive). */
        @JavascriptInterface public boolean saveSettings(String json) {
            try {
                JSONObject patch = new JSONObject(json), st = Store.settings(MainActivity.this);
                Iterator<String> it = patch.keys();
                while (it.hasNext()) { String k = it.next(); st.put(k, patch.get(k)); }
                Store.saveSettings(MainActivity.this, st);
                return true;
            } catch (Exception e) { return false; }
        }

        @JavascriptInterface public String getTrips() { return Store.list(MainActivity.this, "trips.json").toString(); }

        @JavascriptInterface public String getCharges() { return Store.list(MainActivity.this, "charges.json").toString(); }

        @JavascriptInterface public boolean deleteTrip(String id) { return Store.removeById(MainActivity.this, "trips.json", id); }

        @JavascriptInterface public boolean deleteCharge(String id) { return Store.removeById(MainActivity.this, "charges.json", id); }

        @JavascriptInterface public boolean updateTrip(String id, String patchJson) {
            try { return Store.updateById(MainActivity.this, "trips.json", id, new JSONObject(patchJson)); }
            catch (Exception e) { return false; }
        }

        @JavascriptInterface public void openNav(final double lat, final double lng, final String label) {
            ui.post(new Runnable() { @Override public void run() {
                String ll = lat + "," + lng;
                String q = Uri.encode(label == null || label.isEmpty() ? "Destination" : label);
                if (start(new Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=" + ll)))) return;
                if (start(new Intent(Intent.ACTION_VIEW, Uri.parse("geo:" + ll + "?q=" + ll + "(" + q + ")")))) return;
                openExternal("https://www.google.com/maps/dir/?api=1&destination=" + ll + "&travelmode=driving");
            } });
        }

        @JavascriptInterface public void openUrl(final String url) { ui.post(new Runnable() { @Override public void run() { openExternal(url); } }); }

        /** Async: result is delivered to window.onTelegramTest(message). */
        @JavascriptInterface public void telegramTest() {
            new Thread(new Runnable() { @Override public void run() {
                String r = TripService.testTelegram(MainActivity.this);
                js("window.onTelegramTest && window.onTelegramTest(" + JSONObject.quote(r) + ")");
            } }, "tg-test").start();
        }

        @JavascriptInterface public String diag() {
            try {
                JSONObject o = new CarData(MainActivity.this).diag();
                o.put("serviceRunning", TripService.running);
                o.put("locationPermission", checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION)
                    == PackageManager.PERMISSION_GRANTED);
                o.put("telemetry", TripService.latest);
                o.put("app", "1.0 (SDK " + Build.VERSION.SDK_INT + ")");
                return o.toString();
            } catch (Exception e) { return "{}"; }
        }

        /** Launchable apps as [{pkg, cls, label, icon(data URL)}]. Cached; refresh=true re-reads. */
        @JavascriptInterface public String apps(boolean refresh) { return listApps(refresh); }

        @JavascriptInterface public boolean launch(final String pkg, final String cls) {
            Intent i;
            if (cls != null && !cls.isEmpty()) {
                i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
                i.setClassName(pkg, cls);
            } else i = getPackageManager().getLaunchIntentForPackage(pkg);
            if (i == null) return false;
            i.addFlags(Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            return start(i);
        }

        /** Opens the stock (BYD) launcher even when Dolphin Nav is the default Home. */
        @JavascriptInterface public boolean systemHome() {
            ResolveInfo r = otherHome();
            if (r == null) return false;
            Intent i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
            i.setClassName(r.activityInfo.packageName, r.activityInfo.name);
            return start(i);
        }

        @JavascriptInterface public String homeInfo() {
            try {
                ResolveInfo r = otherHome();
                return new JSONObject().put("isDefault", isDefaultHome())
                    .put("other", r == null ? "" : String.valueOf(r.loadLabel(getPackageManager())))
                    .put("otherPkg", r == null ? "" : r.activityInfo.packageName).toString();
            } catch (Exception e) { return "{}"; }
        }

        /** Android's "Default home app" screen, so the user can switch launchers either way. */
        @JavascriptInterface public void openHomeSettings() {
            ui.post(new Runnable() { @Override public void run() {
                if (!start(new Intent(android.provider.Settings.ACTION_HOME_SETTINGS)))
                    start(new Intent(android.provider.Settings.ACTION_SETTINGS));
            } });
        }

        @JavascriptInterface public void toast(final String msg) {
            ui.post(new Runnable() { @Override public void run() { Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show(); } });
        }
    }
}
