package app.flumpd;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * Hands a file in shared storage to another app (an editor, say) as a content link.
 * Only links the app itself has made and granted can be opened, nothing else is exposed.
 */
public class FileShare extends ContentProvider {
    private static final String INTERNAL = "/storage/emulated/0";

    /** Internal shared storage or an SD card / USB drive, the places other apps can be given. */
    static boolean isShared(String path) {
        return path.equals(INTERNAL) || path.startsWith(INTERNAL + "/")
                || path.matches("/storage/(?!emulated(/|$)|self(/|$))[^/]+(/.*)?");
    }

    /** The Files app's address for a folder in shared storage. */
    static Uri folderUri(String path) {
        String volume = "primary";
        String root = INTERNAL;
        if (!path.equals(INTERNAL) && !path.startsWith(INTERNAL + "/")) {
            volume = path.split("/")[2];
            root = "/storage/" + volume;
        }
        String rel = path.length() > root.length() ? path.substring(root.length() + 1) : "";
        return Uri.parse("content://com.android.externalstorage.documents/document/" + volume + "%3A" + Uri.encode(rel));
    }

    static Uri uriFor(String authority, File f) {
        return new Uri.Builder().scheme("content").authority(authority)
                .appendPath("f").appendEncodedPath(Uri.encode(f.getAbsolutePath().substring(1), "/")).build();
    }

    private File fileFor(Uri uri) throws FileNotFoundException {
        String p = uri.getPath();
        if (p == null || !p.startsWith("/f/")) throw new FileNotFoundException("bad link");
        File f = new File("/" + p.substring(3));
        try {
            String c = f.getCanonicalPath();
            if (!isShared(c)) throw new FileNotFoundException("outside shared storage");
        } catch (java.io.IOException e) {
            throw new FileNotFoundException(e.getMessage());
        }
        return f;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(fileFor(uri), ParcelFileDescriptor.parseMode(mode));
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        try {
            File f = fileFor(uri);
            String[] cols = projection != null ? projection : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
            MatrixCursor c = new MatrixCursor(cols);
            Object[] row = new Object[cols.length];
            for (int i = 0; i < cols.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = f.getName();
                else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = f.length();
            }
            c.addRow(row);
            return c;
        } catch (FileNotFoundException e) {
            return null;
        }
    }

    @Override
    public String getType(Uri uri) {
        String n = uri.getLastPathSegment();
        String ext = n == null ? null : MimeTypeMap.getFileExtensionFromUrl(n);
        String m = ext == null ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase());
        return m == null ? "text/plain" : m;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}
