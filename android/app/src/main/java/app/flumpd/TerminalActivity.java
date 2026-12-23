package app.flumpd;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;

import com.termux.terminal.TerminalSession;
import com.termux.terminal.TerminalSessionClient;
import com.termux.view.TerminalView;
import com.termux.view.TerminalViewClient;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * A terminal inside the app: Termux's terminal screen running the bundled shell in the repository folder.
 */
public class TerminalActivity extends Activity implements TerminalSessionClient, TerminalViewClient {
    private static final String TAG = "GitFlumpedTerminal";

    private TerminalView view;
    private TerminalSession session;
    private int textSizeSp = 14;
    private boolean ctrl;
    private boolean alt;
    private Button ctrlButton;
    private Button altButton;
    private Thread.UncaughtExceptionHandler previousHandler;
    private Thread.UncaughtExceptionHandler crashHandler;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        // a crash in here would take the whole app down, so keep its stack trace and show it next time
        final File crashFile = new File(getFilesDir(), "terminal-crash.txt");
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        previousHandler = previous;
        crashHandler = (t, e) -> {
            try {
                java.io.StringWriter sw = new java.io.StringWriter();
                e.printStackTrace(new java.io.PrintWriter(sw));
                String trace = sw.toString();
                // only a crash of the terminal's own code, not one elsewhere in the app
                if (trace.contains("app.flumpd.TerminalActivity") || trace.contains("com.termux.")) {
                    java.io.FileWriter fw = new java.io.FileWriter(crashFile);
                    fw.write(trace);
                    fw.close();
                }
            } catch (Exception ignored) {
                // nothing more can be done
            }
            if (previous != null) previous.uncaughtException(t, e);
        };
        Thread.setDefaultUncaughtExceptionHandler(crashHandler);
        if (crashFile.exists()) {
            String text;
            try {
                java.io.BufferedReader r = new java.io.BufferedReader(new java.io.FileReader(crashFile));
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = r.readLine()) != null) sb.append(line).append('\n');
                r.close();
                text = sb.toString();
            } catch (Exception e) {
                text = String.valueOf(e);
            }
            crashFile.delete();
            showProblem("The terminal crashed last time:\n\n" + text);
            return;
        }
        try {
            start();
        } catch (Throwable t) {
            java.io.StringWriter sw = new java.io.StringWriter();
            t.printStackTrace(new java.io.PrintWriter(sw));
            showProblem("The terminal could not start:\n\n" + sw);
        }
    }

    private void showProblem(String text) {
        android.widget.ScrollView sv = new android.widget.ScrollView(this);
        sv.setBackgroundColor(Color.BLACK);
        android.widget.TextView tv = new android.widget.TextView(this);
        tv.setTextColor(Color.WHITE);
        tv.setTextIsSelectable(true);
        tv.setTypeface(Typeface.MONOSPACE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        tv.setPadding(pad, pad, pad, pad);
        tv.setText(text);
        sv.addView(tv);
        setContentView(sv);
    }

    private void start() {
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.BLACK);

        view = new TerminalView(this, null);
        view.setTerminalViewClient(this);
        view.setIsTerminalViewKeyLoggingEnabled(false);
        applyTextSize();
        view.setFocusable(true);
        view.setFocusableInTouchMode(true);
        root.addView(view, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        // the keys row scrolls, the Exit button stays put at the bottom right
        LinearLayout bottom = new LinearLayout(this);
        bottom.setOrientation(LinearLayout.HORIZONTAL);
        bottom.setBackgroundColor(Color.parseColor("#1c1c1c"));
        bottom.setGravity(Gravity.CENTER_VERTICAL);
        bottom.addView(buildKeyBar(), new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        Button exit = new Button(this);
        exit.setText("Exit");
        exit.setAllCaps(false);
        exit.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        exit.setTextColor(Color.WHITE);
        exit.setBackgroundColor(Color.parseColor("#0366d6"));
        exit.setFocusable(false);
        exit.setFocusableInTouchMode(false);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        exit.setPadding(pad, 0, pad, 0);
        exit.setOnClickListener(v -> finish());
        bottom.addView(exit, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, (int) (44 * getResources().getDisplayMetrics().density)));
        root.addView(bottom, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        setContentView(root);

        File prefix = new File(getFilesDir(), "usr");
        File home = new File(getFilesDir(), "home");
        String dir = getIntent().getStringExtra("dir");
        File cwd = dir != null && new File(dir).isDirectory() ? new File(dir) : home;
        String shell = new File(prefix, "bin/bash").exists() ? prefix + "/bin/bash" : prefix + "/bin/dash";
        String name = new File(shell).getName();

        List<String> env = new ArrayList<>();
        env.add("HOME=" + home);
        env.add("PATH=" + prefix + "/bin:/system/bin");
        env.add("PREFIX=" + prefix);
        env.add("TMPDIR=" + new File(getFilesDir(), "tmp"));
        env.add("LANG=en_US.UTF-8");
        env.add("USER=android");
        env.add("ANDROID_ROOT=/system");
        env.add("ANDROID_DATA=/data");
        env.add("TERM=xterm-256color");
        env.add("COLORTERM=truecolor");
        env.add("TERMINFO=" + prefix + "/share/terminfo");
        env.add("SSL_CERT_FILE=" + prefix + "/etc/tls/cert.pem");
        env.add("GIT_SSL_CAINFO=" + prefix + "/etc/tls/cert.pem");
        env.add("PS1=\\w \\$ ");

        home.mkdirs();
        session = new TerminalSession(shell, cwd.getPath(), new String[]{name}, env.toArray(new String[0]), 2000, this);
        view.attachSession(session);
        view.requestFocus();
        view.postDelayed(this::showKeyboard, 300);
    }

    @Override
    protected void onDestroy() {
        if (session != null) session.finishIfRunning();
        if (Thread.getDefaultUncaughtExceptionHandler() == crashHandler) {
            Thread.setDefaultUncaughtExceptionHandler(previousHandler);
        }
        super.onDestroy();
    }

    /** Back closes the terminal, but asks first while a command is running in it. */
    @Override
    public void onBackPressed() {
        if (!commandRunning()) {
            super.onBackPressed();
            return;
        }
        new android.app.AlertDialog.Builder(this)
                .setMessage("A command is still running. Close the terminal and stop it?")
                .setPositiveButton("Close", (d, w) -> finish())
                .setNegativeButton("Keep open", null)
                .show();
    }

    /** Whether the shell has started something that hasn't finished. */
    private boolean commandRunning() {
        if (session == null || !session.isRunning()) return false;
        String shellPid = String.valueOf(session.getPid());
        File[] all = new File("/proc").listFiles();
        if (all == null) return false;
        for (File d : all) {
            if (!d.getName().matches("[0-9]+")) continue;
            try (java.io.BufferedReader r = new java.io.BufferedReader(new java.io.FileReader(new File(d, "stat")))) {
                // "pid (name) state parent ...", where the name may hold spaces
                String line = r.readLine();
                String[] after = line.substring(line.lastIndexOf(')') + 2).split(" ");
                if (after[1].equals(shellPid) && !after[0].equals("Z")) return true;
            } catch (Exception ignored) {
                // gone already, or not ours to look at
            }
        }
        return false;
    }

    // ------------------------------------------------------------------ keys row

    private HorizontalScrollView buildKeyBar() {
        HorizontalScrollView scroll = new HorizontalScrollView(this);
        scroll.setBackgroundColor(Color.parseColor("#1c1c1c"));
        scroll.setHorizontalScrollBarEnabled(false);
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        scroll.addView(row);

        addKey(row, "ESC", () -> sendKey(KeyEvent.KEYCODE_ESCAPE));
        addKey(row, "TAB", () -> sendKey(KeyEvent.KEYCODE_TAB));
        ctrlButton = addKey(row, "CTRL", () -> {
            ctrl = !ctrl;
            refreshToggles();
        });
        altButton = addKey(row, "ALT", () -> {
            alt = !alt;
            refreshToggles();
        });
        addKey(row, "←", () -> sendKey(KeyEvent.KEYCODE_DPAD_LEFT));
        addKey(row, "↓", () -> sendKey(KeyEvent.KEYCODE_DPAD_DOWN));
        addKey(row, "↑", () -> sendKey(KeyEvent.KEYCODE_DPAD_UP));
        addKey(row, "→", () -> sendKey(KeyEvent.KEYCODE_DPAD_RIGHT));
        addKey(row, "-", () -> typeText("-"));
        addKey(row, "/", () -> typeText("/"));
        addKey(row, "|", () -> typeText("|"));
        addKey(row, "~", () -> typeText("~"));
        addKey(row, "HOME", () -> sendKey(KeyEvent.KEYCODE_MOVE_HOME));
        addKey(row, "END", () -> sendKey(KeyEvent.KEYCODE_MOVE_END));
        addKey(row, "PGUP", () -> sendKey(KeyEvent.KEYCODE_PAGE_UP));
        addKey(row, "PGDN", () -> sendKey(KeyEvent.KEYCODE_PAGE_DOWN));
        return scroll;
    }

    private Button addKey(LinearLayout row, String label, Runnable action) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        b.setTextColor(Color.WHITE);
        b.setBackgroundColor(Color.TRANSPARENT);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setFocusable(false);
        b.setFocusableInTouchMode(false);
        int pad = (int) (12 * getResources().getDisplayMetrics().density);
        b.setPadding(pad, 0, pad, 0);
        b.setOnClickListener(v -> action.run());
        row.addView(b, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, (int) (44 * getResources().getDisplayMetrics().density)));
        return b;
    }

    private void refreshToggles() {
        if (ctrlButton != null) ctrlButton.setTextColor(ctrl ? Color.parseColor("#8ab4f8") : Color.WHITE);
        if (altButton != null) altButton.setTextColor(alt ? Color.parseColor("#8ab4f8") : Color.WHITE);
    }

    private void sendKey(int code) {
        view.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, code));
        view.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, code));
    }

    private void typeText(String s) {
        if (session != null) session.write(s);
    }

    private void applyTextSize() {
        view.setTextSize((int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, textSizeSp, getResources().getDisplayMetrics()));
    }

    private void showKeyboard() {
        InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) imm.showSoftInput(view, 0);
    }

    // ------------------------------------------------------------------ TerminalViewClient

    @Override
    public float onScale(float scale) {
        if (scale < 0.9f || scale > 1.1f) {
            textSizeSp = Math.max(8, Math.min(40, textSizeSp + (scale > 1f ? 1 : -1)));
            applyTextSize();
            return 1.0f;
        }
        return scale;
    }

    @Override
    public void onSingleTapUp(MotionEvent e) {
        showKeyboard();
    }

    @Override
    public boolean shouldBackButtonBeMappedToEscape() {
        return false;
    }

    @Override
    public boolean shouldEnforceCharBasedInput() {
        return true;
    }

    @Override
    public boolean shouldUseCtrlSpaceWorkaround() {
        return false;
    }

    @Override
    public boolean isTerminalViewSelected() {
        return true;
    }

    @Override
    public void copyModeChanged(boolean copyMode) {
        // nothing to do
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent e, TerminalSession s) {
        if (!s.isRunning() && keyCode == KeyEvent.KEYCODE_ENTER) {
            finish();
            return true;
        }
        return false;
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent e) {
        return false;
    }

    @Override
    public boolean onLongPress(MotionEvent event) {
        return false;
    }

    @Override
    public boolean readControlKey() {
        boolean v = ctrl;
        if (v) {
            ctrl = false;
            runOnUiThread(this::refreshToggles);
        }
        return v;
    }

    @Override
    public boolean readAltKey() {
        boolean v = alt;
        if (v) {
            alt = false;
            runOnUiThread(this::refreshToggles);
        }
        return v;
    }

    @Override
    public boolean readShiftKey() {
        return false;
    }

    @Override
    public boolean readFnKey() {
        return false;
    }

    @Override
    public boolean onCodePoint(int codePoint, boolean ctrlDown, TerminalSession s) {
        return false;
    }

    @Override
    public void onEmulatorSet() {
        // nothing to do
    }

    // ------------------------------------------------------------------ TerminalSessionClient

    @Override
    public void onTextChanged(TerminalSession changed) {
        view.onScreenUpdated();
    }

    @Override
    public void onTitleChanged(TerminalSession changed) {
        String t = changed.getTitle();
        setTitle(t == null || t.isEmpty() ? "Terminal" : t);
    }

    @Override
    public void onSessionFinished(TerminalSession finished) {
        // keep the screen so the "process completed" line (and any error before it) can be read
        view.onScreenUpdated();
    }

    @Override
    public void onCopyTextToClipboard(TerminalSession s, String text) {
        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("terminal", text));
    }

    @Override
    public void onPasteTextFromClipboard(TerminalSession s) {
        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (cm == null || !cm.hasPrimaryClip()) return;
        CharSequence t = cm.getPrimaryClip().getItemAt(0).coerceToText(this);
        if (t != null && s.getEmulator() != null) s.getEmulator().paste(t.toString());
    }

    @Override
    public void onBell(TerminalSession s) {
        // no sound
    }

    @Override
    public void onColorsChanged(TerminalSession s) {
        view.onScreenUpdated();
    }

    @Override
    public void onTerminalCursorStateChange(boolean state) {
        // nothing to do
    }

    @Override
    public Integer getTerminalCursorStyle() {
        return null;
    }

    // ------------------------------------------------------------------ logging (both interfaces)

    @Override
    public void logError(String tag, String message) {
        Log.e(tag, message);
    }

    @Override
    public void logWarn(String tag, String message) {
        Log.w(tag, message);
    }

    @Override
    public void logInfo(String tag, String message) {
        Log.i(tag, message);
    }

    @Override
    public void logDebug(String tag, String message) {
        Log.d(tag, message);
    }

    @Override
    public void logVerbose(String tag, String message) {
        Log.v(tag, message);
    }

    @Override
    public void logStackTraceWithMessage(String tag, String message, Exception e) {
        Log.e(tag, message, e);
    }

    @Override
    public void logStackTrace(String tag, Exception e) {
        Log.e(tag, "error", e);
    }
}
