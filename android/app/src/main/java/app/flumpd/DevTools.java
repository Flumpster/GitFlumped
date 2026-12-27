package app.flumpd;

import android.content.Context;
import android.content.res.Configuration;
import android.content.res.Resources;
import android.os.Build;
import android.util.DisplayMetrics;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** The testing tools in developer options. Nothing here does anything with developer mode off. */
final class DevTools {
    private static boolean watching;

    static boolean on(Context c) { return c.getSharedPreferences("dev", 0).getBoolean("on", false); }

    static boolean touches(Context c) { return on(c) && c.getSharedPreferences("dev", 0).getBoolean("showtouch", false); }

    static void setTouches(Context c, boolean v) { c.getSharedPreferences("dev", 0).edit().putBoolean("showtouch", v).apply(); }

    static void setOn(Context c, boolean v) {
        boolean was = on(c);
        c.getSharedPreferences("dev", 0).edit().putBoolean("on", v).apply();
        if (was && !v) {
            setTouches(c, false);
            clearLog(c);
        }
    }

    private static File file(Context c, String kind) { return new File(c.getFilesDir(), "dev-" + kind + ".txt"); }

    private static String version(Context c) {
        try {
            return "GitFlumped " + c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "GitFlumped";
        }
    }

    /** Keeps the last one of each kind, so a page error can't push a crash out. */
    static void note(Context c, String kind, String text) {
        if (!on(c)) return;
        String stamp = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.UK).format(new Date());
        String body = text.length() > 12000 ? text.substring(0, 12000) : text;
        try (FileOutputStream o = new FileOutputStream(file(c, kind))) {
            o.write((stamp + "  " + version(c) + "\n" + body).getBytes("UTF-8"));
        } catch (Exception ignored) {
            // nothing to do if even this fails
        }
    }

    static void watchCrashes(Context c) {
        if (watching) return;
        watching = true;
        final Context app = c.getApplicationContext();
        final Thread.UncaughtExceptionHandler before = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            try {
                note(app, "crash", "Thread: " + t.getName() + "\n" + android.util.Log.getStackTraceString(e));
            } catch (Throwable ignored) {
                // the crash still has to reach Android
            }
            if (before != null) before.uncaughtException(t, e);
        });
    }

    static String log(Context c) {
        StringBuilder s = new StringBuilder();
        for (String[] k : new String[][]{{"crash", "LAST CRASH"}, {"error", "LAST ERROR"}}) {
            File f = file(c, k[0]);
            if (!f.exists()) continue;
            try (FileInputStream in = new FileInputStream(f)) {
                byte[] b = new byte[(int) f.length()];
                int n = 0;
                while (n < b.length) {
                    int got = in.read(b, n, b.length - n);
                    if (got < 0) break;
                    n += got;
                }
                if (s.length() > 0) s.append("\n\n");
                s.append(k[1]).append('\n').append(new String(b, 0, n, "UTF-8"));
            } catch (Exception ignored) {
                // an unreadable file is left out
            }
        }
        return s.toString();
    }

    static void clearLog(Context c) {
        file(c, "crash").delete();
        file(c, "error").delete();
    }

    static String device(Context c) {
        DisplayMetrics real = Resources.getSystem().getDisplayMetrics();
        Configuration conf = c.getResources().getConfiguration();
        String web = "unknown";
        if (Build.VERSION.SDK_INT >= 26) {
            android.content.pm.PackageInfo p = android.webkit.WebView.getCurrentWebViewPackage();
            if (p != null) web = p.packageName + " " + p.versionName;
        }
        return version(c)
                + "\nDevice: " + Build.MANUFACTURER + " " + Build.MODEL
                + "\nAndroid " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")"
                + "\nWebView: " + web
                + "\nScreen: " + real.widthPixels + " x " + real.heightPixels + " px, density " + real.density
                + "\nApp sees: " + conf.screenWidthDp + " x " + conf.screenHeightDp + " dp, smallest " + conf.smallestScreenWidthDp + " dp"
                + "\nLayout: " + (conf.smallestScreenWidthDp >= 600 ? "tablet" : "phone")
                + "\nText size: " + conf.fontScale + "x"
                + "\nTurned: " + (conf.orientation == Configuration.ORIENTATION_LANDSCAPE ? "sideways" : "upright");
    }
}
