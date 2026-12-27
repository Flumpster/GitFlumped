package app.flumpd;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructStat;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.io.FileDescriptor;

/**
 * Everything the WebView side asks for: file system, processes, sockets, HTTP, credential
 * storage and a few app services. Method names and argument order mirror shim/bridge.ts.
 */
final class Native {
    /** An error that carries a Node style code (ENOENT, EACCES, ...). */
    static final class Err extends Exception {
        final String code;
        final String path;

        Err(String code, String message, String path) {
            super(message);
            this.code = code;
            this.path = path;
        }
    }

    private final MainActivity act;
    private final Context ctx;
    private final File filesDir;
    private final File prefix;
    private final Secure secure;

    private final Map<Integer, FileDescriptor> fds = new ConcurrentHashMap<>();
    private final AtomicInteger nextFd = new AtomicInteger(100);

    private final Map<String, Proc> procs = new ConcurrentHashMap<>();
    private final Map<String, ServerSocket> servers = new ConcurrentHashMap<>();
    private final Map<String, Socket> conns = new ConcurrentHashMap<>();
    private final Map<String, ExecutorService> connWriters = new ConcurrentHashMap<>();
    private final AtomicInteger nextConn = new AtomicInteger(1);
    private final Map<String, HttpURLConnection> http = new ConcurrentHashMap<>();

    Native(MainActivity act) {
        this.act = act;
        this.ctx = act.getApplicationContext();
        this.filesDir = ctx.getFilesDir();
        this.prefix = new File(filesDir, "usr");
        this.secure = new Secure(ctx);
        Thread purge = new Thread(this::trashPurgeOld, "trash-purge");
        purge.setDaemon(true);
        purge.start();
    }

    // ------------------------------------------------------------------ dispatch

    Object invoke(String m, JSONArray a) throws Exception {
        switch (m) {
            case "env": return env();

            // ---- fs
            case "fs.exists": return exists(a.getString(0));
            case "fs.stat": return stat(a.getString(0), a.optBoolean(1, false));
            case "fs.readFile": return readFile(a.getString(0), a.isNull(1) ? -1 : a.optLong(1, -1), a.isNull(2) ? -1 : a.optLong(2, -1));
            case "fs.writeFile": return writeFile(a.getString(0), a.getString(1), a.optJSONObject(2));
            case "fs.readdir": return readdir(a.getString(0));
            case "fs.mkdir": mkdir(a.getString(0), a.optBoolean(1, false)); return null;
            // ---- trash (Android has none, so the app keeps its own)
            case "trash.move": return trashMove(a.getString(0));
            case "trash.list": return trashList();
            case "trash.restore": return trashRestore(a.getString(0), a.optString(1, ""));
            case "trash.delete": trashDelete(a.getString(0)); return null;
            case "trash.empty": trashEmpty(); return null;
            case "fs.rm": rm(a.getString(0), a.optBoolean(1, false), a.optBoolean(2, false), a.optBoolean(3, false)); return null;
            case "fs.unlink": Os.remove(a.getString(0)); return null;
            case "fs.rename": Os.rename(a.getString(0), a.getString(1)); return null;
            case "fs.realpath": return new File(a.getString(0)).getCanonicalPath();
            case "fs.readlink": return Os.readlink(a.getString(0));
            case "fs.symlink": Os.symlink(a.getString(0), a.getString(1)); return null;
            case "fs.copyFile": copyFile(a.getString(0), a.getString(1), a.optInt(2, 0)); return null;
            case "fs.cp": cp(new File(a.getString(0)), new File(a.getString(1)), a.optBoolean(2, false)); return null;
            case "fs.utimes": utimes(a.getString(0), a.optDouble(2, 0)); return null;
            case "fs.chmod": Os.chmod(a.getString(0), a.getInt(1)); return null;
            case "fs.mkdtemp": return mkdtemp(a.getString(0));
            case "fs.access": access(a.getString(0), a.optInt(1, 0)); return null;
            case "fs.truncate": truncate(a.getString(0), a.optLong(1, 0)); return null;
            case "fs.open": return open(a.getString(0), a.opt(1), a.optInt(2, 0666));
            case "fs.fread": return fread(a.getInt(0), a.getInt(1), a.isNull(2) ? -1 : a.optLong(2, -1));
            case "fs.fwrite": return fwrite(a.getInt(0), a.getString(1), a.isNull(2) ? -1 : a.optLong(2, -1));
            case "fs.fclose": { FileDescriptor fd = fds.remove(a.getInt(0)); if (fd != null) Os.close(fd); return null; }
            case "fs.fstat": return statOf(Os.fstat(fd(a.getInt(0))));
            case "fs.fchmod": Os.fchmod(fd(a.getInt(0)), a.getInt(1)); return null;
            case "fs.fsync": Os.fsync(fd(a.getInt(0))); return null;
            case "fs.ftruncate": Os.ftruncate(fd(a.getInt(0)), a.optLong(1, 0)); return null;

            // ---- processes
            case "proc.spawn": return spawn(a.getString(0), a.getJSONObject(1));
            case "proc.write": procWrite(a.getString(0), a.getString(1)); return null;
            case "proc.end": procEnd(a.getString(0)); return null;
            case "proc.kill": procKill(a.getString(0), a.isNull(1) ? null : a.optString(1, null)); return null;

            // ---- sockets
            case "net.listen": return netListen(a.getString(0), a.optInt(1, 0));
            case "net.close": netClose(a.getString(0)); return null;
            case "net.write": netWrite(a.getString(0), a.getString(1)); return null;
            case "net.end": netEnd(a.getString(0)); return null;

            // ---- http
            case "http.fetch": return httpFetch(a.getString(0), a.getJSONObject(1));
            case "http.abort": { HttpURLConnection c = http.remove(a.getString(0)); if (c != null) c.disconnect(); return null; }

            // ---- secure store
            case "secure.get": return secure.get(a.getString(0), a.getString(1));
            case "secure.set": secure.set(a.getString(0), a.getString(1), a.getString(2)); return null;
            case "secure.delete": return secure.delete(a.getString(0), a.getString(1));
            case "secure.list": return secure.list(a.getString(0));

            // ---- app
            case "app.openExternal": openExternal(a.getString(0)); return null;
            case "app.openPath": openPath(a.optString(0, "")); return null;
            case "app.openWith": openWith(a.optString(0, "")); return null;
            case "app.listOpenWith": return listOpenWith(a.optString(0, ""));
            case "app.openWithApp": openWithApp(a.optString(0, ""), a.optString(1, ""), a.optString(2, "")); return null;
            case "app.listEditors": return listEditors();
            case "app.openInEditor": openInEditor(a.optString(0, ""), a.optString(1, "")); return null;
            case "app.version": return appVersion();
            case "dev.set": DevTools.setOn(ctx, a.optBoolean(0, false)); return null;
            case "dev.touches": return DevTools.touches(ctx);
            case "dev.setTouches": DevTools.setTouches(ctx, a.optBoolean(0, false)); return null;
            case "dev.log": return DevTools.log(ctx);
            case "dev.clearLog": DevTools.clearLog(ctx); return null;
            case "dev.device": return DevTools.device(act);
            case "update.start": updateStart(a.getString(0), a.optString(1, ""), a.optString(2, "")); return null;
            case "update.status": return updateStatus();
            case "update.cancel": updCancel = true; return null;
            case "update.install": return updateInstall();
            case "app.openTerminal": openTerminal(a.optString(0, "")); return null;
            case "app.notify": notify(a.getString(0), a.optString(1, ""), a.optString(2, ""), a.optString(3, "")); return null;
            case "app.notificationsPermission": return notificationsPermission();
            case "app.darkMode": return isDarkMode();
            case "app.requestNotifications": requestNotifications(); return notificationsEnabled();
            case "app.notificationSettings": notificationSettings(); return null;
            case "app.readLogs": return readLogs(a.getString(0));
            case "app.clearLogs": clearLogs(a.getString(0)); return null;
            case "app.shareText": shareText(a.optString(0, ""), a.optString(1, "")); return null;
            case "app.clipboardWrite": clipboardWrite(a.optString(0, "")); return null;
            case "app.clipboardRead": return clipboardRead();
            case "app.requestAllFiles": act.requestAllFiles(); return null;
            case "window.fullscreen": act.setFullScreen(a.optBoolean(0, false)); return null;
            case "app.setShortcuts": setShortcuts(a.getString(0)); return null;
            case "app.exit": act.runOnUiThread(act::finishAndRemoveTask); return null;
            default:
                throw new Err("ENOSYS", "unknown native method " + m, null);
        }
    }

    // ------------------------------------------------------------------ errors

    static JSONObject errorJson(Throwable t, String path) {
        String code = "EIO";
        String msg = String.valueOf(t.getMessage());
        String p = path;
        if (t instanceof Err) {
            code = ((Err) t).code;
            if (((Err) t).path != null) p = ((Err) t).path;
        } else if (t instanceof ErrnoException) {
            code = OsConstants.errnoName(((ErrnoException) t).errno);
            if (code == null) code = "EIO";
        } else {
            java.util.regex.Matcher mt = java.util.regex.Pattern.compile("\\b(E[A-Z0-9]{3,10})\\b").matcher(msg);
            if (mt.find()) {
                code = mt.group(1);
            } else if (msg.contains("error=2,")) {
                code = "ENOENT";
            } else if (msg.contains("error=13,")) {
                code = "EACCES";
            } else if (t instanceof java.io.FileNotFoundException) {
                code = "ENOENT";
            }
        }
        JSONObject o = new JSONObject();
        try {
            o.put("__err", true);
            o.put("code", code);
            o.put("message", code + ": " + msg + (p != null ? ", '" + p + "'" : ""));
            if (p != null) o.put("path", p);
        } catch (Exception ignored) {
            // cannot happen
        }
        return o;
    }

    // ------------------------------------------------------------------ env

    private JSONObject env() throws Exception {
        JSONObject o = new JSONObject();
        File home = new File(filesDir, "home");
        File sd = Environment.getExternalStorageDirectory();
        o.put("appId", ctx.getPackageName());
        o.put("filesDir", filesDir.getPath());
        o.put("prefix", prefix.getPath());
        o.put("home", home.getPath());
        o.put("tmp", new File(filesDir, "tmp").getPath());
        o.put("logs", new File(filesDir, "logs").getPath());
        boolean all = act.hasAllFiles();
        o.put("documents", (all ? new File(sd, "Documents") : new File(filesDir, "Documents")).getPath());
        o.put("downloads", (all ? new File(sd, "Download") : new File(filesDir, "Download")).getPath());
        o.put("sdcard", sd.getPath());
        o.put("hasAllFiles", act.hasAllFiles());
        o.put("apiLevel", Build.VERSION.SDK_INT);
        String vn = "";
        try {
            vn = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName;
        } catch (Exception ignored) {
            // keep empty
        }
        o.put("versionName", vn);
        o.put("isTablet", ctx.getResources().getConfiguration().smallestScreenWidthDp >= 600);
        o.put("model", Build.MODEL);
        o.put("release", Build.VERSION.RELEASE);
        JSONObject e = new JSONObject();
        e.put("HOME", home.getPath());
        e.put("PATH", prefix + "/bin:/system/bin");
        e.put("TMPDIR", new File(filesDir, "tmp").getPath());
        e.put("PREFIX", prefix.getPath());
        e.put("LANG", "en_US.UTF-8");
        e.put("USER", "android");
        e.put("ANDROID_ROOT", "/system");
        e.put("ANDROID_DATA", "/data");
        e.put("GIT_SSL_CAINFO", prefix + "/etc/tls/cert.pem");
        e.put("SSL_CERT_FILE", prefix + "/etc/tls/cert.pem");
        e.put("TERM", "xterm-256color");
        o.put("env", e);
        return o;
    }

    // ------------------------------------------------------------------ fs

    private FileDescriptor fd(int id) throws Err {
        FileDescriptor fd = fds.get(id);
        if (fd == null) throw new Err("EBADF", "bad file descriptor", null);
        return fd;
    }

    private boolean exists(String p) {
        try {
            Os.stat(p);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static JSONObject statOf(StructStat s) throws Exception {
        JSONObject o = new JSONObject();
        o.put("dev", s.st_dev);
        o.put("ino", s.st_ino);
        o.put("mode", s.st_mode);
        o.put("nlink", s.st_nlink);
        o.put("uid", s.st_uid);
        o.put("gid", s.st_gid);
        o.put("rdev", s.st_rdev);
        o.put("size", s.st_size);
        o.put("blksize", s.st_blksize);
        o.put("blocks", s.st_blocks);
        o.put("atimeMs", s.st_atime * 1000.0);
        o.put("mtimeMs", s.st_mtime * 1000.0);
        o.put("ctimeMs", s.st_ctime * 1000.0);
        o.put("birthtimeMs", s.st_ctime * 1000.0);
        return o;
    }

    private JSONObject stat(String p, boolean lstat) throws Exception {
        StructStat s = lstat ? Os.lstat(p) : Os.stat(p);
        JSONObject o = statOf(s);
        // Os.stat only has whole seconds on older Androids; File knows the milliseconds.
        if (!lstat) {
            long ms = new File(p).lastModified();
            if (ms > 0) o.put("mtimeMs", (double) ms);
        }
        return o;
    }

    private String readFile(String p, long start, long end) throws Exception {
        try (FileInputStream in = new FileInputStream(p)) {
            if (OsConstants.S_ISDIR(Os.fstat(in.getFD()).st_mode)) {
                throw new Err("EISDIR", "illegal operation on a directory, read", p);
            }
            if (start > 0) {
                long skipped = 0;
                while (skipped < start) {
                    long n = in.skip(start - skipped);
                    if (n <= 0) break;
                    skipped += n;
                }
            }
            long limit = end >= 0 && start >= 0 ? Math.max(0, end - start) : Long.MAX_VALUE;
            ByteArrayOutputStream bo = new ByteArrayOutputStream(Math.max(32, (int) Math.min(in.available() + 1, 1 << 24)));
            byte[] buf = new byte[1 << 16];
            long total = 0;
            while (total < limit) {
                int want = (int) Math.min(buf.length, limit - total);
                int n = in.read(buf, 0, want);
                if (n < 0) break;
                bo.write(buf, 0, n);
                total += n;
            }
            return Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP);
        }
    }

    private Object writeFile(String p, String b64, JSONObject o) throws Exception {
        String flag = o != null ? o.optString("flag", "w") : "w";
        boolean append = flag.startsWith("a");
        boolean excl = flag.contains("x");
        File f = new File(p);
        boolean existed = f.exists();
        if (excl && existed) throw new Err("EEXIST", "file already exists, open", p);
        byte[] data = Base64.decode(b64, Base64.NO_WRAP);
        try (FileOutputStream out = new FileOutputStream(f, append)) {
            out.write(data);
        }
        if (!existed && o != null && o.has("mode") && !o.isNull("mode")) {
            Os.chmod(p, o.getInt("mode"));
        }
        return null;
    }

    private JSONArray readdir(String p) throws Exception {
        StructStat st = Os.lstat(p);
        if (OsConstants.S_ISLNK(st.st_mode)) st = Os.stat(p);
        if (!OsConstants.S_ISDIR(st.st_mode)) throw new Err("ENOTDIR", "not a directory, scandir", p);
        String[] names = new File(p).list();
        if (names == null) throw new Err("EACCES", "permission denied, scandir", p);
        JSONArray out = new JSONArray();
        for (String n : names) {
            String t = "o";
            try {
                int mode = Os.lstat(p + "/" + n).st_mode;
                if (OsConstants.S_ISDIR(mode)) t = "d";
                else if (OsConstants.S_ISLNK(mode)) t = "l";
                else if (OsConstants.S_ISREG(mode)) t = "f";
            } catch (Exception ignored) {
                // vanished while listing
            }
            JSONObject e = new JSONObject();
            e.put("n", n);
            e.put("t", t);
            out.put(e);
        }
        return out;
    }

    private void mkdir(String p, boolean recursive) throws Exception {
        if (!recursive) {
            Os.mkdir(p, 0777);
            return;
        }
        File f = new File(p);
        if (f.isDirectory()) return;
        if (!f.mkdirs() && !f.isDirectory()) {
            // work out the real reason
            File up = f.getParentFile();
            while (up != null && !up.exists()) up = up.getParentFile();
            if (up != null && !up.isDirectory()) throw new Err("ENOTDIR", "not a directory, mkdir", p);
            throw new Err("EACCES", "permission denied, mkdir", p);
        }
    }

    private void rm(String p, boolean recursive, boolean force, boolean dirOnly) throws Exception {
        StructStat st;
        try {
            st = Os.lstat(p);
        } catch (ErrnoException e) {
            if (force && e.errno == OsConstants.ENOENT) return;
            throw e;
        }
        if (OsConstants.S_ISDIR(st.st_mode)) {
            if (!recursive) {
                Os.remove(p);
                return;
            }
            String[] kids = new File(p).list();
            if (kids != null) for (String k : kids) rm(p + "/" + k, true, true, false);
            Os.remove(p);
        } else {
            if (dirOnly) throw new Err("ENOTDIR", "not a directory, rmdir", p);
            Os.remove(p);
        }
    }

    // ------------------------------------------------------------------ trash
    // Discarded changes and removed repositories are moved into the app's own Trash (a folder per item with a
    // small description beside it) instead of being deleted, and can be put back from File > Trash. Anything
    // older than 30 days is deleted for good when the app starts.

    private static final long TRASH_KEEP_MS = 30L * 24 * 60 * 60 * 1000;

    private File trashDir() {
        File d = new File(filesDir, "trash");
        d.mkdirs();
        return d;
    }

    private static boolean lexists(String p) {
        try {
            Os.lstat(p);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** Moves a file or folder. Across storage areas a rename isn't possible, so it is copied and then removed. */
    // Returns null, or what stopped the original being removed after the copy was already complete. The copy is
    // never thrown away at that point: part of the original may be gone, so it can be the only whole one.
    private Exception moveTree(String from, String to) throws Exception {
        File parent = new File(to).getParentFile();
        if (parent != null) parent.mkdirs();
        try {
            Os.rename(from, to);
            return null;
        } catch (ErrnoException ignored) {
            // another storage area: copy instead
        }
        try {
            cp(new File(from), new File(to), true);
        } catch (Throwable t) {
            rm(to, true, true, false);
            throw t;
        }
        try {
            rm(from, true, true, false);
        } catch (Exception e) {
            return e;
        }
        return null;
    }

    private JSONObject trashMove(String path) throws Exception {
        StructStat st = Os.lstat(path);
        String id = System.currentTimeMillis() + "-" + (int) (Math.random() * 100000);
        File dir = new File(trashDir(), id);
        dir.mkdirs();
        File item = new File(dir, "item");
        Exception left;
        try {
            left = moveTree(path, item.getPath());
        } catch (Throwable t) {
            rm(dir.getPath(), true, true, false);
            throw t;
        }
        JSONObject meta = new JSONObject();
        meta.put("id", id);
        meta.put("path", path);
        meta.put("name", new File(path).getName());
        meta.put("time", System.currentTimeMillis());
        meta.put("dir", OsConstants.S_ISDIR(st.st_mode));
        meta.put("size", OsConstants.S_ISREG(st.st_mode) ? st.st_size : -1);
        try (FileOutputStream o = new FileOutputStream(new File(dir, "meta.json"))) {
            o.write(meta.toString().getBytes("UTF-8"));
        }
        if (left != null) throw new Err("EIO", "Couldn’t remove all of it. A complete copy is in File > Trash", path);
        return meta;
    }

    private JSONObject trashMeta(File dir) {
        try {
            File mf = new File(dir, "meta.json");
            if (!mf.isFile() || !new File(dir, "item").exists() && !lexists(new File(dir, "item").getPath())) return null;
            byte[] b = new byte[(int) mf.length()];
            try (FileInputStream in = new FileInputStream(mf)) {
                int off = 0;
                while (off < b.length) {
                    int n = in.read(b, off, b.length - off);
                    if (n < 0) break;
                    off += n;
                }
            }
            return new JSONObject(new String(b, "UTF-8"));
        } catch (Exception e) {
            return null;
        }
    }

    private JSONArray trashList() throws Exception {
        java.util.ArrayList<JSONObject> all = new java.util.ArrayList<>();
        File[] dirs = trashDir().listFiles();
        if (dirs != null) {
            for (File d : dirs) {
                JSONObject m = trashMeta(d);
                if (m != null) all.add(m);
            }
        }
        java.util.Collections.sort(all, (x, y) -> Long.compare(y.optLong("time"), x.optLong("time")));
        JSONArray out = new JSONArray();
        for (JSONObject m : all) out.put(m);
        return out;
    }

    private static String besideName(String path) {
        File f = new File(path);
        String name = f.getName();
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int i = 1; i < 1000; i++) {
            String n = base + (i == 1 ? " (restored)" : " (restored " + i + ")") + ext;
            File c = new File(f.getParentFile(), n);
            if (!lexists(c.getPath())) return c.getPath();
        }
        return path + ".restored";
    }

    /** mode "" asks first ("exists" comes back when something is in the way), "beside" restores next to it, "replace" puts the old one in the Trash. */
    private String trashRestore(String id, String mode) throws Exception {
        if (id.contains("/") || id.contains("..")) throw new Err("EINVAL", "bad trash id", id);
        File dir = new File(trashDir(), id);
        JSONObject m = trashMeta(dir);
        if (m == null) throw new Err("ENOENT", "that item is no longer in the Trash", id);
        String target = m.getString("path");
        if (lexists(target)) {
            if ("replace".equals(mode)) trashMove(target);
            else if ("beside".equals(mode)) target = besideName(target);
            else return "exists";
        }
        moveTree(new File(dir, "item").getPath(), target);
        try {
            rm(dir.getPath(), true, true, false);
        } catch (Exception ignored) {
            // the restore itself worked, a leftover in the Trash expires on its own
        }
        return "ok:" + target;
    }

    private void trashDelete(String id) throws Exception {
        if (id.contains("/") || id.contains("..")) throw new Err("EINVAL", "bad trash id", id);
        rm(new File(trashDir(), id).getPath(), true, true, false);
    }

    private void trashEmpty() throws Exception {
        File[] dirs = trashDir().listFiles();
        if (dirs != null) for (File d : dirs) rm(d.getPath(), true, true, false);
    }

    private void trashPurgeOld() {
        try {
            File[] dirs = trashDir().listFiles();
            if (dirs == null) return;
            long now = System.currentTimeMillis();
            for (File d : dirs) {
                JSONObject m = trashMeta(d);
                long t = m != null ? m.optLong("time", 0) : d.lastModified();
                if (now - t > TRASH_KEEP_MS) rm(d.getPath(), true, true, false);
            }
        } catch (Throwable ignored) {
            // clearing out is best effort
        }
    }

    /** The shortcuts shown when the app's icon is held: a few repositories to jump straight into. */
    private void setShortcuts(String json) {
        try {
            android.content.pm.ShortcutManager sm = ctx.getSystemService(android.content.pm.ShortcutManager.class);
            if (sm == null) return;
            JSONArray list = new JSONArray(json);
            java.util.ArrayList<android.content.pm.ShortcutInfo> out = new java.util.ArrayList<>();
            int max = Math.min(list.length(), Math.max(1, Math.min(sm.getMaxShortcutCountPerActivity(), 4)));
            for (int i = 0; i < max; i++) {
                JSONObject o = list.getJSONObject(i);
                String path = o.getString("path");
                Intent in = new Intent(ctx, MainActivity.class);
                in.setAction(Intent.ACTION_MAIN);
                in.putExtra("flump.repo", path);
                in.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                out.add(new android.content.pm.ShortcutInfo.Builder(ctx, "repo-" + Integer.toHexString(path.hashCode()))
                        .setShortLabel(o.getString("name"))
                        .setLongLabel(o.getString("name"))
                        .setIcon(android.graphics.drawable.Icon.createWithResource(ctx, R.drawable.ic_repo_shortcut))
                        .setRank(i)
                        .setIntent(in)
                        .build());
            }
            sm.setDynamicShortcuts(out);
        } catch (Throwable ignored) {
            // shortcuts are a convenience
        }
    }

    private void copyFile(String from, String to, int mode) throws Exception {
        if ((mode & 1) != 0 && exists(to)) throw new Err("EEXIST", "file already exists, copyfile", to);
        try (InputStream in = new FileInputStream(from); OutputStream out = new FileOutputStream(to)) {
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
        try {
            Os.chmod(to, Os.stat(from).st_mode & 07777);
        } catch (Exception ignored) {
            // shared storage does not keep modes
        }
    }

    private void cp(File from, File to, boolean recursive) throws Exception {
        StructStat st = Os.lstat(from.getPath());
        if (OsConstants.S_ISLNK(st.st_mode)) {
            try {
                Os.symlink(Os.readlink(from.getPath()), to.getPath());
            } catch (ErrnoException e) {
                if (e.errno != OsConstants.EEXIST) throw e;
            }
        } else if (OsConstants.S_ISDIR(st.st_mode)) {
            if (!recursive) throw new Err("EISDIR", "is a directory, cp", from.getPath());
            to.mkdirs();
            String[] kids = from.list();
            if (kids != null) for (String k : kids) cp(new File(from, k), new File(to, k), true);
        } else {
            copyFile(from.getPath(), to.getPath(), 0);
        }
    }

    private void access(String p, int mode) throws Exception {
        if (Os.access(p, mode)) return;
        try {
            Os.lstat(p);
        } catch (ErrnoException e) {
            throw e;
        }
        throw new Err("EACCES", "permission denied, access", p);
    }

    private void utimes(String p, double mtimeSeconds) {
        new File(p).setLastModified((long) (mtimeSeconds * 1000));
    }

    private String mkdtemp(String prefixPath) throws Exception {
        String chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
        java.util.Random r = new java.security.SecureRandom();
        for (int i = 0; i < 100; i++) {
            StringBuilder sb = new StringBuilder(prefixPath);
            for (int j = 0; j < 6; j++) sb.append(chars.charAt(r.nextInt(chars.length())));
            try {
                Os.mkdir(sb.toString(), 0700);
                return sb.toString();
            } catch (ErrnoException e) {
                if (e.errno != OsConstants.EEXIST) throw e;
            }
        }
        throw new Err("EEXIST", "could not create a unique temporary directory", prefixPath);
    }

    private void truncate(String p, long len) throws Exception {
        FileDescriptor fd = Os.open(p, OsConstants.O_WRONLY, 0);
        try {
            Os.ftruncate(fd, len);
        } finally {
            Os.close(fd);
        }
    }

    private int flagsOf(Object f) {
        if (f instanceof Number) return ((Number) f).intValue();
        String s = f == null ? "r" : String.valueOf(f);
        boolean plus = s.contains("+");
        int fl;
        if (s.startsWith("w")) fl = (plus ? OsConstants.O_RDWR : OsConstants.O_WRONLY) | OsConstants.O_CREAT | OsConstants.O_TRUNC;
        else if (s.startsWith("a")) fl = (plus ? OsConstants.O_RDWR : OsConstants.O_WRONLY) | OsConstants.O_CREAT | OsConstants.O_APPEND;
        else fl = plus ? OsConstants.O_RDWR : OsConstants.O_RDONLY;
        if (s.contains("x")) fl |= OsConstants.O_EXCL;
        return fl;
    }

    private int open(String p, Object flags, int mode) throws Exception {
        FileDescriptor fd = Os.open(p, flagsOf(flags), mode);
        int id = nextFd.getAndIncrement();
        fds.put(id, fd);
        return id;
    }

    private String fread(int id, int len, long pos) throws Exception {
        FileDescriptor fd = fd(id);
        if (len < 0) {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[1 << 16];
            long off = 0;
            while (true) {
                int n = Os.pread(fd, buf, 0, buf.length, off);
                if (n <= 0) break;
                bo.write(buf, 0, n);
                off += n;
            }
            return Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP);
        }
        byte[] buf = new byte[len];
        int n = pos >= 0 ? Os.pread(fd, buf, 0, len, pos) : Os.read(fd, buf, 0, len);
        if (n < 0) n = 0;
        return Base64.encodeToString(buf, 0, n, Base64.NO_WRAP);
    }

    private int fwrite(int id, String b64, long pos) throws Exception {
        FileDescriptor fd = fd(id);
        byte[] data = Base64.decode(b64, Base64.NO_WRAP);
        int off = 0;
        while (off < data.length) {
            int n = pos >= 0 ? Os.pwrite(fd, data, off, data.length - off, pos + off)
                    : Os.write(fd, data, off, data.length - off);
            if (n <= 0) break;
            off += n;
        }
        return off;
    }

    // ------------------------------------------------------------------ processes

    private final class Proc {
        final Process process;
        final ExecutorService writer = Executors.newSingleThreadExecutor();
        final long started = System.currentTimeMillis();
        volatile String killedWith;
        volatile String cwd = "";
        volatile File stdinFile;

        Proc(Process p) {
            this.process = p;
        }
    }

    private static int pidOf(Process p) {
        try {
            java.lang.reflect.Method m = Process.class.getMethod("pid");
            return ((Number) m.invoke(p)).intValue();
        } catch (Throwable ignored) {
            // fall through
        }
        try {
            java.lang.reflect.Field f = p.getClass().getDeclaredField("pid");
            f.setAccessible(true);
            return f.getInt(p);
        } catch (Throwable ignored) {
            return -1;
        }
    }

    private static int signalNumber(String name) {
        if (name == null) return OsConstants.SIGTERM;
        switch (name) {
            case "SIGKILL": return OsConstants.SIGKILL;
            case "SIGINT": return OsConstants.SIGINT;
            case "SIGHUP": return OsConstants.SIGHUP;
            case "SIGQUIT": return OsConstants.SIGQUIT;
            case "SIGPIPE": return OsConstants.SIGPIPE;
            default: return OsConstants.SIGTERM;
        }
    }

    // While a git command has been running for a few seconds a quiet foreground service keeps the app alive
    // in the background. It stops again a moment after the last command has finished.
    private final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
    private boolean workService; // only touched on the main thread
    private final Runnable workCheck = this::runWorkCheck;

    private void runWorkCheck() {
        long now = System.currentTimeMillis();
        boolean busy = false;
        for (Proc p : procs.values()) {
            if (now - p.started > 4000) {
                busy = true;
                break;
            }
        }
        try {
            if (busy && !workService) {
                workService = true;
                ctx.startForegroundService(new Intent(ctx, GitService.class));
            } else if (procs.isEmpty() && workService) {
                workService = false;
                ctx.stopService(new Intent(ctx, GitService.class));
            }
        } catch (Throwable e) {
            workService = false; // Android refused to start it from the background: the command runs as before
        }
    }

    private int spawn(String id, JSONObject o) throws Exception {
        String file = o.getString("file");
        JSONArray args = o.optJSONArray("args");
        java.util.ArrayList<String> cmd = new java.util.ArrayList<>();
        Object shell = o.opt("shell");
        boolean useShell = shell != null && shell != JSONObject.NULL && !Boolean.FALSE.equals(shell) && !"".equals(shell);
        if (useShell) {
            String sh = shell instanceof String ? (String) shell : prefix + "/bin/sh";
            StringBuilder line = new StringBuilder(file);
            if (args != null) for (int i = 0; i < args.length(); i++) line.append(' ').append(args.getString(i));
            cmd.add(sh);
            cmd.add("-c");
            cmd.add(line.toString());
        } else {
            cmd.add(file);
            if (args != null) for (int i = 0; i < args.length(); i++) cmd.add(args.getString(i));
        }
        ProcessBuilder pb = new ProcessBuilder(cmd);
        String cwd = o.optString("cwd", "");
        if (!cwd.isEmpty() && !o.isNull("cwd")) pb.directory(new File(cwd));
        JSONObject env = o.optJSONObject("env");
        if (env != null) {
            Map<String, String> e = pb.environment();
            e.clear();
            Iterator<String> it = env.keys();
            while (it.hasNext()) {
                String k = it.next();
                if (!env.isNull(k)) e.put(k, env.getString(k));
            }
        }
        // Input that is already known goes in as a file: git then always sees a clean end of input.
        File stdinFile = null;
        if (o.has("stdin") && !o.isNull("stdin")) {
            stdinFile = new File(new File(filesDir, "tmp"), "stdin-" + id);
            byte[] in = Base64.decode(o.getString("stdin"), Base64.NO_WRAP);
            try (java.io.FileOutputStream fo = new java.io.FileOutputStream(stdinFile)) {
                fo.write(in);
            }
            pb.redirectInput(stdinFile);
        }
        removeStaleLocks(cmd, cwd);
        final Process process;
        try {
            process = pb.start();
        } catch (IOException e) {
            File f = new File(file);
            if (!file.contains("/") || !f.exists()) throw new Err("ENOENT", "spawn " + file + " ENOENT", file);
            throw e;
        }
        final Proc proc = new Proc(process);
        proc.cwd = cwd;
        proc.stdinFile = stdinFile;
        procs.put(id, proc);
        main.postDelayed(workCheck, 4500);

        Thread tOut = pump(id, process.getInputStream(), "out", "outend");
        Thread tErr = pump(id, process.getErrorStream(), "err", "errend");
        Thread waiter = new Thread(() -> {
            int code = -1;
            try {
                code = process.waitFor();
                // A background helper started by git (e.g. auto maintenance after a commit) can keep
                // these pipes open long after git itself has exited, so don't wait for them forever.
                tOut.join(1500);
                tErr.join(1500);
            } catch (InterruptedException ignored) {
                // exit with whatever we have
            }
            JSONObject r = new JSONObject();
            try {
                if (proc.killedWith != null) {
                    r.put("code", JSONObject.NULL);
                    r.put("signal", proc.killedWith);
                } else if (code > 128 && code < 160 && code != 129) {
                    r.put("code", JSONObject.NULL);
                    r.put("signal", signalName(code - 128));
                } else {
                    r.put("code", code);
                    r.put("signal", JSONObject.NULL);
                }
            } catch (Exception ignored) {
                // cannot happen
            }
            procs.remove(id);
            main.postDelayed(workCheck, 3000);
            if (proc.stdinFile != null) proc.stdinFile.delete();
            proc.writer.shutdown();
            act.emit(id, "exit", r.toString());
        }, "proc-wait-" + id);
        waiter.setDaemon(true);
        waiter.start();
        return pidOf(process);
    }

    // A git command that was cut off (app closed, killed) leaves its lock file behind, and every later
    // command then fails. A lock with no git running in that repository, neither ours nor one started in the
    // in-app terminal, is stale and is removed.
    private void removeStaleLocks(java.util.List<String> cmd, String cwd) {
        try {
            if (cwd == null || cwd.isEmpty() || cmd.isEmpty() || !cmd.get(0).endsWith("/git")) return;
            for (Proc p : procs.values()) {
                if (cwd.equals(p.cwd)) return;
            }
            if (gitRunningIn(cwd)) return;
            String[] names = {"index.lock", "HEAD.lock", "shallow.lock", "packed-refs.lock", "config.lock"};
            for (String n : names) {
                File f = new File(cwd, ".git/" + n);
                if (f.exists() && System.currentTimeMillis() - f.lastModified() > 3000 && f.delete()) {
                }
            }
        } catch (Throwable ignored) {
            // best effort
        }
    }

    /** Any git of this app's user working in this folder, the terminal's included (Android hides other apps'). */
    private boolean gitRunningIn(String cwd) throws Exception {
        String root = new File(cwd).getCanonicalPath();
        File[] all = new File("/proc").listFiles();
        if (all == null) return false;
        for (File d : all) {
            if (!d.getName().matches("[0-9]+")) continue;
            try (FileInputStream in = new FileInputStream(new File(d, "cmdline"))) {
                byte[] b = new byte[4096];
                int n = in.read(b);
                if (n <= 0) continue;
                int end = 0;
                while (end < n && b[end] != 0) end++;
                String name = new File(new String(b, 0, end, "UTF-8")).getName();
                if (!name.equals("git") && !name.startsWith("git-")) continue;
                String at = Os.readlink(d.getPath() + "/cwd");
                if (at.equals(root) || at.startsWith(root + "/")) return true;
            } catch (Exception ignored) {
                // gone already, or not ours to look at
            }
        }
        return false;
    }

    private static String signalName(int n) {
        if (n == OsConstants.SIGKILL) return "SIGKILL";
        if (n == OsConstants.SIGTERM) return "SIGTERM";
        if (n == OsConstants.SIGINT) return "SIGINT";
        if (n == OsConstants.SIGHUP) return "SIGHUP";
        if (n == OsConstants.SIGPIPE) return "SIGPIPE";
        if (n == OsConstants.SIGSEGV) return "SIGSEGV";
        if (n == OsConstants.SIGABRT) return "SIGABRT";
        return "SIG" + n;
    }

    private Thread pump(String id, InputStream in, String type, String endType) {
        Thread t = new Thread(() -> {
            byte[] buf = new byte[1 << 16];
            try {
                int n;
                while ((n = in.read(buf)) > 0) {
                    act.emit(id, type, Base64.encodeToString(buf, 0, n, Base64.NO_WRAP));
                }
            } catch (IOException ignored) {
                // stream closed
            }
            act.emit(id, endType, "");
        }, "proc-" + type + "-" + id);
        t.setDaemon(true);
        t.start();
        return t;
    }

    private void procWrite(String id, String b64) throws Exception {
        Proc p = procs.get(id);
        if (p == null) return;
        final byte[] data = Base64.decode(b64, Base64.NO_WRAP);
        try {
            p.writer.submit(() -> {
                try {
                    OutputStream os = p.process.getOutputStream();
                    os.write(data);
                    os.flush();
                } catch (IOException ignored) {
                    // the process closed its stdin
                }
            }).get();
        } catch (java.util.concurrent.RejectedExecutionException ignored) {
            // already finished
        }
    }

    private void procEnd(String id) {
        Proc p = procs.get(id);
        if (p == null) return;
        try {
            p.writer.submit(() -> {
                try {
                    p.process.getOutputStream().close();
                } catch (IOException ignored) {
                    // already closed
                }
            });
        } catch (java.util.concurrent.RejectedExecutionException ignored) {
            // already finished
        }
    }

    private void procKill(String id, String signal) {
        Proc p = procs.get(id);
        if (p == null) return;
        String name = signal == null ? "SIGTERM" : signal;
        p.killedWith = name;
        int pid = pidOf(p.process);
        try {
            if (pid > 0) Os.kill(pid, signalNumber(name));
            else p.process.destroy();
        } catch (Exception e) {
            p.process.destroy();
        }
    }

    // ------------------------------------------------------------------ sockets

    private int netListen(String id, int port) throws Exception {
        final ServerSocket ss = new ServerSocket(port, 50, InetAddress.getByName("127.0.0.1"));
        servers.put(id, ss);
        Thread t = new Thread(() -> {
            while (!ss.isClosed()) {
                try {
                    Socket s = ss.accept();
                    String cid = "c" + nextConn.getAndIncrement();
                    conns.put(cid, s);
                    connWriters.put(cid, Executors.newSingleThreadExecutor());
                    // the JS side must hear about the connection before any of its data
                    act.emit(id, "conn", cid);
                    Thread r = new Thread(() -> readConn(cid, s), "conn-" + cid);
                    r.setDaemon(true);
                    r.start();
                } catch (IOException e) {
                    break;
                }
            }
        }, "accept-" + id);
        t.setDaemon(true);
        t.start();
        return ss.getLocalPort();
    }

    private void readConn(String cid, Socket s) {
        byte[] buf = new byte[1 << 15];
        try {
            InputStream in = s.getInputStream();
            int n;
            while ((n = in.read(buf)) > 0) {
                act.emit(cid, "data", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP));
            }
        } catch (IOException ignored) {
            // reset
        }
        act.emit(cid, "end", "");
    }

    private void netClose(String id) {
        ServerSocket ss = servers.remove(id);
        if (ss != null) {
            try {
                ss.close();
            } catch (IOException ignored) {
                // already closed
            }
        }
    }

    private void netWrite(String cid, String b64) throws Exception {
        Socket s = conns.get(cid);
        ExecutorService ex = connWriters.get(cid);
        if (s == null || ex == null) return;
        final byte[] data = Base64.decode(b64, Base64.NO_WRAP);
        ex.submit(() -> {
            try {
                OutputStream os = s.getOutputStream();
                os.write(data);
                os.flush();
            } catch (IOException ignored) {
                // peer went away
            }
        }).get();
    }

    private void netEnd(String cid) {
        Socket s = conns.get(cid);
        ExecutorService ex = connWriters.get(cid);
        if (s == null || ex == null) return;
        ex.submit(() -> {
            try {
                s.shutdownOutput();
            } catch (IOException ignored) {
                // already closed
            }
            try {
                // the peer normally closes after our FIN; make sure we never leak the socket
                Thread.sleep(2000);
                s.close();
            } catch (Exception ignored) {
                // done
            }
            conns.remove(cid);
            connWriters.remove(cid);
        });
    }

    // ------------------------------------------------------------------ http

    /** A lookup of the host's address sometimes fails for a moment on a phone. A plain read is safe to try again. */
    private JSONObject httpFetch(String id, JSONObject o) throws Exception {
        String method = o.optString("method", "GET").toUpperCase();
        boolean safe = (method.equals("GET") || method.equals("HEAD")) && (o.isNull("body") || o.optString("body", "").isEmpty());
        for (int attempt = 0; ; attempt++) {
            try {
                return httpFetchOnce(id, o);
            } catch (java.net.UnknownHostException e) {
                if (!safe || attempt >= 2) throw e;
                Thread.sleep(600L * (attempt + 1));
            }
        }
    }

    private JSONObject httpFetchOnce(String id, JSONObject o) throws Exception {
        URL url = new URL(o.getString("url"));
        HttpURLConnection c = (HttpURLConnection) url.openConnection();
        http.put(id, c);
        try {
            c.setConnectTimeout(30000);
            c.setReadTimeout(120000);
            String redirect = o.optString("redirect", "follow");
            c.setInstanceFollowRedirects("follow".equals(redirect));
            c.setRequestMethod(o.optString("method", "GET").toUpperCase());
            JSONArray hs = o.optJSONArray("headers");
            if (hs != null) {
                for (int i = 0; i < hs.length(); i++) {
                    JSONArray kv = hs.getJSONArray(i);
                    String k = kv.getString(0);
                    // let the platform negotiate (and undo) compression itself
                    if (k.equalsIgnoreCase("accept-encoding")) continue;
                    c.addRequestProperty(k, kv.getString(1));
                }
            }
            String body = o.optString("body", "");
            if (!o.isNull("body") && !body.isEmpty()) {
                byte[] bytes = Base64.decode(body, Base64.NO_WRAP);
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream os = c.getOutputStream()) {
                    os.write(bytes);
                }
            }
            int status = c.getResponseCode();
            InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            if (in != null) {
                try (InputStream i2 = in) {
                    byte[] buf = new byte[1 << 16];
                    int n;
                    while ((n = i2.read(buf)) > 0) bo.write(buf, 0, n);
                }
            }
            JSONArray headers = new JSONArray();
            for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
                String k = e.getKey();
                if (k == null) continue;
                String kl = k.toLowerCase();
                if (kl.equals("content-encoding") || kl.equals("content-length") || kl.equals("transfer-encoding")) continue;
                for (String v : e.getValue()) {
                    JSONArray kv = new JSONArray();
                    kv.put(k);
                    kv.put(v);
                    headers.put(kv);
                }
            }
            JSONObject r = new JSONObject();
            r.put("status", status);
            r.put("statusText", c.getResponseMessage() == null ? "" : c.getResponseMessage());
            r.put("headers", headers);
            r.put("body", Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP));
            r.put("url", c.getURL().toString());
            return r;
        } finally {
            http.remove(id);
            c.disconnect();
        }
    }

    // ------------------------------------------------------------------ app services

    /** Opens the in-app terminal in the given folder. */
    private void openTerminal(final String dir) {
        act.runOnUiThread(() -> {
            Intent i = new Intent(ctx, TerminalActivity.class);
            if (!dir.isEmpty()) i.putExtra("dir", dir);
            act.startActivity(i);
        });
    }

    // ------------------------------------------------------------------ app updates
    // The page finds the newest release, then asks for its APK to be downloaded (with a progress
    // bar from update.status), checked against the release's SHA-256 file, and installed through
    // Android's package installer. The same signing key makes it replace this app in place.

    private volatile String updPhase = "idle"; // idle, downloading, done, installing, prompt, installed, error
    private volatile long updReceived, updTotal;
    private volatile String updError = "";
    private volatile boolean updCancel;
    private File updFile;
    private android.content.BroadcastReceiver installReceiver;

    private String appVersion() throws Exception {
        return ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName;
    }

    private JSONObject updateStatus() throws Exception {
        JSONObject o = new JSONObject();
        o.put("phase", updPhase);
        o.put("received", updReceived);
        o.put("total", updTotal);
        o.put("error", updError);
        return o;
    }

    private static boolean updateHostOk(String host) {
        return host.equals("api.github.com") || host.equals("github.com")
                || host.endsWith(".github.com") || host.endsWith(".githubusercontent.com") || host.endsWith(".amazonaws.com");
    }

    /** Opens a download, following redirects by hand so the sign-in token only goes to GitHub itself. */
    private HttpURLConnection updateOpen(String url, String token) throws IOException {
        String cur = url;
        for (int i = 0; i < 8; i++) {
            java.net.URL u = new java.net.URL(cur);
            if (!u.getProtocol().equals("https") || !updateHostOk(u.getHost())) throw new IOException("The download address isn’t allowed.");
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "GitFlumped");
            c.setRequestProperty("Accept", "application/octet-stream");
            if (token != null && !token.isEmpty() && (u.getHost().equals("api.github.com") || u.getHost().equals("github.com"))) {
                c.setRequestProperty("Authorization", "Bearer " + token);
            }
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new IOException("The download address sent us in a circle.");
                cur = new java.net.URL(u, loc).toString();
                continue;
            }
            if (code != 200) {
                c.disconnect();
                throw new IOException("GitHub answered " + code + " for the download.");
            }
            return c;
        }
        throw new IOException("The download address sent us in a circle.");
    }

    private void updateStart(final String apkUrl, final String sumsUrl, final String token) {
        if (updPhase.equals("downloading") || updPhase.equals("installing")) return;
        updPhase = "downloading";
        updReceived = 0;
        updTotal = 0;
        updError = "";
        updCancel = false;
        Thread t = new Thread(() -> {
            try {
                File dir = new File(ctx.getCacheDir(), "update");
                dir.mkdirs();
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) f.delete();
                File out = new File(dir, "update.apk");
                java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
                HttpURLConnection c = updateOpen(apkUrl, token);
                updTotal = c.getContentLengthLong();
                try (InputStream in = c.getInputStream(); java.io.FileOutputStream fo = new java.io.FileOutputStream(out)) {
                    byte[] buf = new byte[1 << 16];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        if (updCancel) {
                            out.delete();
                            updPhase = "idle";
                            return;
                        }
                        fo.write(buf, 0, n);
                        md.update(buf, 0, n);
                        updReceived += n;
                    }
                } finally {
                    c.disconnect();
                }
                if (!sumsUrl.isEmpty()) {
                    HttpURLConnection sc = updateOpen(sumsUrl, token);
                    String sums;
                    try (InputStream in = sc.getInputStream(); java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream()) {
                        byte[] b = new byte[4096];
                        int n;
                        while ((n = in.read(b)) > 0) bo.write(b, 0, n);
                        sums = bo.toString("UTF-8");
                    } finally {
                        sc.disconnect();
                    }
                    String want = null;
                    for (String line : sums.split("\n")) {
                        String[] p = line.trim().split("\\s+");
                        if (p.length >= 2 && p[1].replace("*", "").endsWith(".apk")) {
                            want = p[0].toLowerCase();
                            break;
                        }
                    }
                    StringBuilder hex = new StringBuilder();
                    for (byte b : md.digest()) hex.append(String.format("%02x", b));
                    if (want == null) {
                        out.delete();
                        throw new IOException("The fingerprint file on the release doesn’t list the APK, so the download can’t be checked and was thrown away.");
                    }
                    if (!want.equals(hex.toString())) {
                        out.delete();
                        throw new IOException("The downloaded file didn’t match its fingerprint, so it may be damaged and was thrown away. Try again.");
                    }
                }
                updFile = out;
                updPhase = "done";
            } catch (Throwable e) {
                updError = e.getMessage() != null ? e.getMessage() : "The download didn’t work.";
                updPhase = "error";
            }
        }, "update-download");
        t.setDaemon(true);
        t.start();
    }

    private void registerInstallReceiver() {
        if (installReceiver != null) return;
        installReceiver = new android.content.BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent intent) {
                int status = intent.getIntExtra(android.content.pm.PackageInstaller.EXTRA_STATUS, android.content.pm.PackageInstaller.STATUS_FAILURE);
                if (status == android.content.pm.PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                    if (confirm != null) {
                        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        updPhase = "prompt";
                        try {
                            ctx.startActivity(confirm);
                        } catch (Exception e) {
                            updError = "Android didn’t open its install screen.";
                            updPhase = "error";
                        }
                    }
                } else if (status == android.content.pm.PackageInstaller.STATUS_SUCCESS) {
                    updPhase = "installed";
                } else if (status == android.content.pm.PackageInstaller.STATUS_FAILURE_ABORTED) {
                    updError = "";
                    updPhase = "done"; // the install screen was cancelled: try again any time
                } else {
                    String m = intent.getStringExtra(android.content.pm.PackageInstaller.EXTRA_STATUS_MESSAGE);
                    updError = m != null ? m : "Android couldn’t install the update.";
                    updPhase = "error";
                }
            }
        };
        ctx.registerReceiver(installReceiver, new android.content.IntentFilter("app.flumpd.INSTALL_RESULT"));
    }

    /** Returns "started", "permission" (Android needs "install unknown apps" switched on), "none" or "error:...". */
    private String updateInstall() {
        try {
            if (updFile == null || !updFile.exists()) return "none";
            if (Build.VERSION.SDK_INT >= 26 && !ctx.getPackageManager().canRequestPackageInstalls()) {
                Intent i = new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(i);
                return "permission";
            }
            updPhase = "installing";
            updError = "";
            android.content.pm.PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
            android.content.pm.PackageInstaller.SessionParams params = new android.content.pm.PackageInstaller.SessionParams(
                    android.content.pm.PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(ctx.getPackageName());
            if (Build.VERSION.SDK_INT >= 31) {
                // lets Android skip its confirm screen for an update of this app when it is allowed to
                params.setRequireUserAction(android.content.pm.PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            }
            int id = installer.createSession(params);
            android.content.pm.PackageInstaller.Session session = installer.openSession(id);
            try (java.io.OutputStream os = session.openWrite("update.apk", 0, updFile.length());
                 InputStream in = new java.io.FileInputStream(updFile)) {
                byte[] buf = new byte[1 << 16];
                int n;
                while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
                session.fsync(os);
            }
            registerInstallReceiver();
            Intent result = new Intent("app.flumpd.INSTALL_RESULT").setPackage(ctx.getPackageName());
            android.app.PendingIntent pi = android.app.PendingIntent.getBroadcast(ctx, id, result, android.app.PendingIntent.FLAG_UPDATE_CURRENT);
            session.commit(pi.getIntentSender());
            session.close();
            return "started";
        } catch (Throwable e) {
            updPhase = "error";
            updError = e.getMessage() != null ? e.getMessage() : "Android couldn’t install the update.";
            return "error:" + updError;
        }
    }

    /** Opens a folder in the Files app, or a file in whichever app handles it. */
    private void openPath(final String path) {
        act.runOnUiThread(() -> {
            try {
                File f = new File(path);
                if (!FileShare.isShared(path)) {
                    android.widget.Toast.makeText(ctx, "This is in the app's private storage, so no other app can open it. Pick a folder in Shared storage.", android.widget.Toast.LENGTH_LONG).show();
                    return;
                }
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                if (f.isDirectory()) {
                    Uri u = FileShare.folderUri(path);
                    i.setDataAndType(u, "vnd.android.document/directory");
                    try {
                        act.startActivity(i);
                    } catch (Exception first) {
                        Intent j = new Intent(Intent.ACTION_VIEW);
                        j.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        j.setDataAndType(Uri.parse(path), "resource/folder");
                        act.startActivity(j);
                    }
                } else {
                    android.os.StrictMode.setVmPolicy(new android.os.StrictMode.VmPolicy.Builder().build());
                    String ext = android.webkit.MimeTypeMap.getFileExtensionFromUrl(Uri.fromFile(f).toString());
                    String mime = ext == null ? null : android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase());
                    i.setDataAndType(fileUri(f), mime == null ? "text/plain" : mime);
                    act.startActivity(i);
                }
            } catch (Exception e) {
                android.widget.Toast.makeText(ctx, "No app on this device could open it.", android.widget.Toast.LENGTH_LONG).show();
            }
        });
    }

    // a content link other apps can open (a file:// link is refused by apps like Acode)
    private static Uri fileUri(File f) {
        return FileShare.uriFor("app.flumpd.files", f);
    }

    private static final String[][] EDITORS = {
        {"Acode", "com.foxdebug.acode"},
        {"Squircle CE", "com.blacksquircle.ui"},
        {"Xed-Editor", "com.rk.xededitor"},
        {"Spck Editor", "io.spck"},
        {"Markor", "net.gsantner.markor"},
        {"QuickEdit", "com.rhmsoft.edit"},
    };

    private JSONArray listEditors() {
        JSONArray out = new JSONArray();
        for (String[] e : EDITORS) {
            try {
                ctx.getPackageManager().getPackageInfo(e[1], 0);
                JSONObject o = new JSONObject();
                o.put("name", e[0]);
                o.put("pkg", e[1]);
                out.put(o);
            } catch (Exception ignored) {
                // not installed
            }
        }
        return out;
    }

    private void openInEditor(final String pkg, final String path) {
        final File f = new File(path);
        act.runOnUiThread(() -> {
            try {
                if (!FileShare.isShared(path)) {
                    android.widget.Toast.makeText(ctx, "This is in the app's private storage, so no other app can open it. Pick a folder in Shared storage.", android.widget.Toast.LENGTH_LONG).show();
                    return;
                }
                if (f.isDirectory()) {
                    // editors cannot be handed a folder, so copy its path and open the editor
                    ClipboardManager cm = (ClipboardManager) ctx.getSystemService(Context.CLIPBOARD_SERVICE);
                    cm.setPrimaryClip(ClipData.newPlainText("text", path));
                    Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(pkg);
                    if (launch == null) throw new Exception("not installed");
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    act.startActivity(launch);
                    android.widget.Toast.makeText(ctx, "Folder path copied. Paste it in the editor's open folder box.", android.widget.Toast.LENGTH_LONG).show();
                    return;
                }
                android.os.StrictMode.setVmPolicy(new android.os.StrictMode.VmPolicy.Builder().build());
                String ext = android.webkit.MimeTypeMap.getFileExtensionFromUrl(Uri.fromFile(f).toString());
                String mime = ext == null ? null : android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase());
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setPackage(pkg);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                Uri link = fileUri(f);
                i.setDataAndType(link, mime == null ? "text/plain" : mime);
                i.setClipData(ClipData.newRawUri("", link));
                act.startActivity(i);
            } catch (Exception e) {
                android.widget.Toast.makeText(ctx, "That editor could not open it.", android.widget.Toast.LENGTH_LONG).show();
            }
        });
    }

    /** The intent that views a file through this app's own file link. */
    private Intent viewIntentFor(File f) {
        android.os.StrictMode.setVmPolicy(new android.os.StrictMode.VmPolicy.Builder().build());
        String ext = android.webkit.MimeTypeMap.getFileExtensionFromUrl(Uri.fromFile(f).toString());
        String mime = ext == null ? null : android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase());
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        Uri link = fileUri(f);
        i.setDataAndType(link, mime == null ? "text/plain" : mime);
        i.setClipData(ClipData.newRawUri("", link));
        return i;
    }

    /** The apps that can open a file, one entry per app, with their name and icon, for the in-app "Open with" list. */
    private JSONArray listOpenWith(String path) throws Exception {
        JSONArray out = new JSONArray();
        File f = new File(path);
        if (f.isDirectory() || !FileShare.isShared(path)) return out;
        android.content.pm.PackageManager pm = ctx.getPackageManager();
        java.util.List<android.content.pm.ResolveInfo> found = pm.queryIntentActivities(viewIntentFor(f), 0);
        java.util.HashSet<String> seen = new java.util.HashSet<>();
        java.util.ArrayList<JSONObject> rows = new java.util.ArrayList<>();
        for (android.content.pm.ResolveInfo ri : found) {
            android.content.pm.ActivityInfo ai = ri.activityInfo;
            if (ai == null || !ai.exported || ai.packageName.equals(ctx.getPackageName())) continue;
            if (!seen.add(ai.packageName)) continue;
            JSONObject o = new JSONObject();
            o.put("pkg", ai.packageName);
            o.put("cls", ai.name);
            o.put("name", String.valueOf(ri.loadLabel(pm)));
            try {
                android.graphics.drawable.Drawable d = ri.loadIcon(pm);
                android.graphics.Bitmap bmp = android.graphics.Bitmap.createBitmap(96, 96, android.graphics.Bitmap.Config.ARGB_8888);
                android.graphics.Canvas c = new android.graphics.Canvas(bmp);
                d.setBounds(0, 0, 96, 96);
                d.draw(c);
                java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, bo);
                o.put("icon", android.util.Base64.encodeToString(bo.toByteArray(), android.util.Base64.NO_WRAP));
            } catch (Throwable ignored) {
                // no icon, the name is enough
            }
            rows.add(o);
        }
        java.util.Collections.sort(rows, (x, y) -> x.optString("name").compareToIgnoreCase(y.optString("name")));
        for (JSONObject o : rows) out.put(o);
        return out;
    }

    /** Opens a file in the one app picked from the in-app "Open with" list. */
    private void openWithApp(final String path, final String pkg, final String cls) {
        act.runOnUiThread(() -> {
            try {
                Intent i = viewIntentFor(new File(path));
                i.setClassName(pkg, cls);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                act.startActivity(i);
            } catch (Exception e) {
                android.widget.Toast.makeText(ctx, "That app could not open it.", android.widget.Toast.LENGTH_LONG).show();
            }
        });
    }

    private void openWith(final String path) {
        File f = new File(path);
        if (f.isDirectory()) {
            // a folder: offer every app that says it can open folders
            act.runOnUiThread(() -> {
                try {
                    if (!FileShare.isShared(path)) {
                        android.widget.Toast.makeText(ctx, "This is in the app's private storage, so no other app can open it. Pick a folder in Shared storage.", android.widget.Toast.LENGTH_LONG).show();
                        return;
                    }
                    Intent i = new Intent(Intent.ACTION_VIEW);
                    i.setDataAndType(FileShare.folderUri(path), "vnd.android.document/directory");
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    Intent chooser = Intent.createChooser(i, "Open in editor");
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    act.startActivity(chooser);
                } catch (Exception e) {
                    android.widget.Toast.makeText(ctx, "No app on this device could open the folder.", android.widget.Toast.LENGTH_LONG).show();
                }
            });
            return;
        }
        act.runOnUiThread(() -> {
            try {
                if (!FileShare.isShared(path)) {
                    android.widget.Toast.makeText(ctx, "This is in the app's private storage, so no other app can open it. Pick a folder in Shared storage.", android.widget.Toast.LENGTH_LONG).show();
                    return;
                }
                android.os.StrictMode.setVmPolicy(new android.os.StrictMode.VmPolicy.Builder().build());
                String ext = android.webkit.MimeTypeMap.getFileExtensionFromUrl(Uri.fromFile(f).toString());
                String mime = ext == null ? null : android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase());
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                Uri link = fileUri(f);
                i.setDataAndType(link, mime == null ? "text/plain" : mime);
                i.setClipData(android.content.ClipData.newRawUri("", link));
                Intent chooser = Intent.createChooser(i, "Open in editor");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                act.startActivity(chooser);
            } catch (Exception e) {
                android.widget.Toast.makeText(ctx, "No app on this device could open it.", android.widget.Toast.LENGTH_LONG).show();
            }
        });
    }

    private void openExternal(String url) {
        act.runOnUiThread(() -> {
            try {
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                act.startActivity(i);
            } catch (Exception ignored) {
                // no app can open it
            }
        });
    }

    /** Empties every log file in a folder, so the next look at the logs only has fresh lines. */
    private void clearLogs(String dir) {
        File[] files = new File(dir).listFiles();
        if (files == null) return;
        for (File f : files) {
            if (!f.isFile()) continue;
            try (java.io.FileOutputStream o = new java.io.FileOutputStream(f, false)) {
                // opening without append empties the file
            } catch (Exception ignored) {
                // a file that can't be emptied just stays
            }
        }
    }

    /** The tail of each log file, newest file first, as plain text. Nothing is written anywhere. */
    private String readLogs(String dir) throws Exception {
        File[] files = new File(dir).listFiles();
        if (files == null || files.length == 0) return "There are no log files yet.";
        java.util.Arrays.sort(files, (x, y) -> Long.compare(y.lastModified(), x.lastModified()));
        StringBuilder sb = new StringBuilder();
        final int perFile = 60 * 1024;
        for (File f : files) {
            if (!f.isFile() || sb.length() > 200 * 1024) continue;
            sb.append("===== ").append(f.getName()).append(" =====\n");
            try (java.io.RandomAccessFile r = new java.io.RandomAccessFile(f, "r")) {
                long len = r.length();
                long from = Math.max(0, len - perFile);
                r.seek(from);
                byte[] buf = new byte[(int) (len - from)];
                r.readFully(buf);
                if (from > 0) sb.append("(older lines left out)\n");
                sb.append(new String(buf, "UTF-8")).append("\n");
            } catch (Exception e) {
                sb.append("(could not read: ").append(e.getMessage()).append(")\n");
            }
        }
        return sb.toString();
    }

    /** Hands text to Android's share sheet. */
    private void shareText(String title, String text) {
        act.runOnUiThread(() -> {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_SUBJECT, title);
            i.putExtra(Intent.EXTRA_TEXT, text.length() > 400000 ? text.substring(text.length() - 400000) : text);
            act.startActivity(Intent.createChooser(i, title));
        });
    }

    /** True when the device is in dark mode. The WebView can't tell on its own because the app theme is a light one. */
    boolean isDarkMode() {
        int night = ctx.getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK;
        return night == android.content.res.Configuration.UI_MODE_NIGHT_YES;
    }

    /** "default" until Android 13 and up has been asked once, so the Options page can offer its own Allow link. */
    private String notificationsPermission() {
        if (notificationsEnabled()) return "granted";
        boolean asked = ctx.getSharedPreferences("flump", Context.MODE_PRIVATE).getBoolean("notifAsked", false);
        return Build.VERSION.SDK_INT >= 33 && !asked ? "default" : "denied";
    }

    private boolean notificationsEnabled() {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        return nm != null && nm.areNotificationsEnabled();
    }

    /** Android 13 and up ask the person once. Before that, notifications are on unless switched off in settings. */
    private void requestNotifications() {
        if (Build.VERSION.SDK_INT >= 33 && !notificationsEnabled()) {
            act.runOnUiThread(() -> act.requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 77));
        }
    }

    /** Opens Android's own notification settings for this app. */
    private void notificationSettings() {
        act.runOnUiThread(() -> {
            try {
                Intent i = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                i.putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                act.startActivity(i);
            } catch (Exception e) {
                android.widget.Toast.makeText(ctx, "Could not open the notification settings.", android.widget.Toast.LENGTH_LONG).show();
            }
        });
    }

    private void notify(String title, String body, String id, String info) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        String channel = "desktop";
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(channel, "Notifications", NotificationManager.IMPORTANCE_DEFAULT));
        }
        int code = (int) (System.nanoTime() & 0x7fffffff);
        Intent open = new Intent(ctx, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (!id.isEmpty()) {
            open.putExtra("flump_notif_id", id);
            open.putExtra("flump_notif_info", info);
        }
        PendingIntent pi = PendingIntent.getActivity(ctx, code, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        android.app.Notification n = new android.app.Notification.Builder(ctx, channel)
                .setSmallIcon(R.drawable.ic_stat_hero)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new android.app.Notification.BigTextStyle().bigText(body))
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build();
        nm.notify(code, n);
    }

    private void clipboardWrite(String text) throws Exception {
        final CountDownLatch done = new CountDownLatch(1);
        act.runOnUiThread(() -> {
            try {
                ClipboardManager cm = (ClipboardManager) ctx.getSystemService(Context.CLIPBOARD_SERVICE);
                cm.setPrimaryClip(ClipData.newPlainText("text", text));
            } finally {
                done.countDown();
            }
        });
        done.await();
    }

    private String clipboardRead() throws Exception {
        final CountDownLatch done = new CountDownLatch(1);
        final String[] out = {""};
        act.runOnUiThread(() -> {
            try {
                ClipboardManager cm = (ClipboardManager) ctx.getSystemService(Context.CLIPBOARD_SERVICE);
                ClipData d = cm.getPrimaryClip();
                if (d != null && d.getItemCount() > 0) {
                    CharSequence t = d.getItemAt(0).coerceToText(ctx);
                    if (t != null) out[0] = t.toString();
                }
            } finally {
                done.countDown();
            }
        });
        done.await();
        return out[0];
    }
}
