package app.flumpd;

import android.content.Context;
import android.content.res.AssetManager;
import android.system.Os;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * First-run setup: unpack the bundled git (a Termux userland whose path was rewritten to this
 * app's private directory) and the static resources Desktop reads from disk.
 */
final class Bootstrap {
    private Bootstrap() {}

    static void run(Context ctx, Runnable progress) throws Exception {
        File files = ctx.getFilesDir();
        for (String d : new String[]{"home", "tmp", "logs", "Documents", "Download", "app", "userdata"}) {
            new File(files, d).mkdirs();
        }

        long stamp = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).lastUpdateTime;
        File marker = new File(files, ".bootstrap-stamp");
        String want = String.valueOf(stamp);
        String have = marker.exists() ? readText(marker).trim() : "";
        File usr = new File(files, "usr");
        if (want.equals(have) && new File(usr, "bin/git").exists()) {
            return;
        }
        if (progress != null) progress.run();

        // static files + emoji for Desktop's __dirname
        File app = new File(files, "app");
        deleteTree(new File(app, "static"));
        copyAsset(ctx.getAssets(), "www/static", new File(app, "static"));
        copyAsset(ctx.getAssets(), "www/emoji.json", new File(app, "emoji.json"));

        // the git userland
        File tmp = new File(files, "usr.new");
        deleteTree(tmp);
        tmp.mkdirs();
        try (InputStream in = ctx.getAssets().open("usr.zip");
             ZipInputStream zin = new ZipInputStream(in)) {
            byte[] buf = new byte[1 << 16];
            ZipEntry e;
            while ((e = zin.getNextEntry()) != null) {
                File out = new File(tmp, e.getName());
                if (e.isDirectory()) {
                    out.mkdirs();
                    continue;
                }
                File parent = out.getParentFile();
                if (parent != null) parent.mkdirs();
                try (OutputStream os = new FileOutputStream(out)) {
                    int n;
                    while ((n = zin.read(buf)) > 0) os.write(buf, 0, n);
                }
            }
        }
        // manifest: "L<TAB>link<TAB>target" and "X<TAB>path"
        try (InputStream in = ctx.getAssets().open("usr.manifest");
             BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = r.readLine()) != null) {
                String[] p = line.split("\t");
                if (p.length >= 3 && p[0].equals("L")) {
                    File link = new File(tmp, p[1]);
                    File parent = link.getParentFile();
                    if (parent != null) parent.mkdirs();
                    try {
                        Os.symlink(p[2], link.getPath());
                    } catch (Exception ignored) {
                        // already there
                    }
                } else if (p.length >= 2 && p[0].equals("X")) {
                    File f = new File(tmp, p[1]);
                    if (f.exists()) Os.chmod(f.getPath(), 0755);
                }
            }
        }
        deleteTree(usr);
        if (!tmp.renameTo(usr)) {
            throw new java.io.IOException("could not move the git userland into place");
        }
        try (OutputStream os = new FileOutputStream(marker)) {
            os.write(want.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static String readText(File f) throws Exception {
        try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
            byte[] b = new byte[(int) f.length()];
            int off = 0;
            while (off < b.length) {
                int n = in.read(b, off, b.length - off);
                if (n < 0) break;
                off += n;
            }
            return new String(b, 0, off, StandardCharsets.UTF_8);
        }
    }

    static void copyAsset(AssetManager am, String path, File dest) throws Exception {
        String[] kids = am.list(path);
        if (kids != null && kids.length > 0) {
            dest.mkdirs();
            for (String k : kids) copyAsset(am, path + "/" + k, new File(dest, k));
            return;
        }
        File parent = dest.getParentFile();
        if (parent != null) parent.mkdirs();
        try (InputStream in = am.open(path); OutputStream out = new FileOutputStream(dest)) {
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        } catch (java.io.FileNotFoundException missing) {
            // an empty directory in assets
            dest.mkdirs();
        }
    }

    static void deleteTree(File f) {
        if (f == null) return;
        try {
            if (Os.lstat(f.getPath()) == null) return;
        } catch (Exception e) {
            return;
        }
        try {
            if (android.system.OsConstants.S_ISDIR(Os.lstat(f.getPath()).st_mode)) {
                String[] kids = f.list();
                if (kids != null) for (String k : kids) deleteTree(new File(f, k));
            }
            Os.remove(f.getPath());
        } catch (Exception ignored) {
            // best effort
        }
    }
}
