package app.flumpd;

import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** The object exposed to the page as window.AndroidBridge. */
final class Bridge {
    private final MainActivity act;
    private final Native nat;
    private final ExecutorService pool = Executors.newCachedThreadPool();

    Bridge(MainActivity act, Native nat) {
        this.act = act;
        this.nat = nat;
    }

    private static String firstString(JSONArray a) {
        try {
            return a.length() > 0 && a.get(0) instanceof String ? a.getString(0) : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static String encode(Object r, boolean forSync) {
        if (r == null) return forSync ? "null" : "";
        if (r instanceof String) return JSONObject.quote((String) r);
        if (r instanceof JSONObject || r instanceof JSONArray) return r.toString();
        if (r == JSONObject.NULL) return "null";
        return String.valueOf(r);
    }

    @JavascriptInterface
    public String callSync(String method, String argsJson) {
        JSONArray args;
        try {
            args = new JSONArray(argsJson);
        } catch (Exception e) {
            return Native.errorJson(e, null).toString();
        }
        try {
            String r = encode(nat.invoke(method, args), true);
            return r;
        } catch (Throwable t) {
            return Native.errorJson(t, firstString(args)).toString();
        }
    }

    @JavascriptInterface
    public void call(final int id, final String method, final String argsJson) {
        pool.execute(() -> {
            JSONArray args = null;
            try {
                args = new JSONArray(argsJson);
                String payload = encode(nat.invoke(method, args), false);
                act.reply(id, true, payload);
            } catch (Throwable t) {
                act.reply(id, false, Native.errorJson(t, args == null ? null : firstString(args)).toString());
            }
        });
    }
}
