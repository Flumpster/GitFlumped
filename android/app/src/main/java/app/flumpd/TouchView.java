package app.flumpd;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;

/**
 * A dot under each finger, with a line following it that stays for the whole drag and fades once the finger lifts.
 * A finger held still gets a ring that fills up, and a tap lingers for a moment. It only draws, touches carry on underneath.
 */
class TouchView extends View {
    private static final class Trail {
        final Path path = new Path();
        float x, y, restX, restY;
        long restAt, liftedAt;
    }

    private static final long FADE = 900L;
    private final HashMap<Integer, Trail> down = new HashMap<>();
    private final ArrayList<Trail> done = new ArrayList<>();
    private final RectF box = new RectF();
    private final Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float dp;
    private final int slop;
    private final long hold = ViewConfiguration.getLongPressTimeout();

    TouchView(Context context) {
        super(context);
        dp = getResources().getDisplayMetrics().density;
        slop = ViewConfiguration.get(context).getScaledTouchSlop();
        line.setStyle(Paint.Style.STROKE);
        line.setStrokeCap(Paint.Cap.ROUND);
        line.setStrokeJoin(Paint.Join.ROUND);
        line.setStrokeWidth(5 * dp);
        line.setColor(0xFFFF3D7F);
        fill.setColor(0x88FF3D7F);
        ring.setStyle(Paint.Style.STROKE);
        ring.setStrokeWidth(2 * dp);
        ring.setColor(0xFFFFFFFF);
    }

    private void lift(int id) {
        Trail t = down.remove(id);
        if (t == null) return;
        t.liftedAt = SystemClock.uptimeMillis();
        done.add(t);
    }

    void touch(MotionEvent ev) {
        long now = SystemClock.uptimeMillis();
        int[] at = new int[2];
        getLocationOnScreen(at);
        // where the window sits on the screen, in case it doesn't start at the top corner
        float dx = ev.getRawX() - ev.getX() - at[0];
        float dy = ev.getRawY() - ev.getY() - at[1];
        switch (ev.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
            case MotionEvent.ACTION_POINTER_DOWN: {
                int i = ev.getActionIndex();
                int id = ev.getPointerId(i);
                lift(id);
                Trail t = new Trail();
                t.x = t.restX = ev.getX(i) + dx;
                t.y = t.restY = ev.getY(i) + dy;
                t.restAt = now;
                t.path.moveTo(t.x, t.y);
                down.put(id, t);
                break;
            }
            case MotionEvent.ACTION_MOVE:
                for (int i = 0; i < ev.getPointerCount(); i++) {
                    Trail t = down.get(ev.getPointerId(i));
                    if (t == null) continue;
                    t.x = ev.getX(i) + dx;
                    t.y = ev.getY(i) + dy;
                    t.path.lineTo(t.x, t.y);
                    if (Math.hypot(t.x - t.restX, t.y - t.restY) > slop) {
                        t.restX = t.x;
                        t.restY = t.y;
                        t.restAt = now;
                    }
                }
                break;
            case MotionEvent.ACTION_POINTER_UP:
                lift(ev.getPointerId(ev.getActionIndex()));
                break;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                for (Integer id : new ArrayList<>(down.keySet())) lift(id);
                break;
            default:
                break;
        }
        invalidate();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        long now = SystemClock.uptimeMillis();
        boolean more = false;
        for (Iterator<Trail> it = done.iterator(); it.hasNext(); ) {
            Trail t = it.next();
            if (now - t.liftedAt >= FADE) {
                it.remove();
                continue;
            }
            float left = 1f - (float) (now - t.liftedAt) / FADE;
            line.setAlpha((int) (220 * left));
            canvas.drawPath(t.path, line);
            canvas.drawCircle(t.x, t.y, (22 + 14 * (1f - left)) * dp, line);
            more = true;
        }
        for (Trail t : down.values()) {
            line.setAlpha(220);
            canvas.drawPath(t.path, line);
            canvas.drawCircle(t.x, t.y, 22 * dp, fill);
            canvas.drawCircle(t.x, t.y, 22 * dp, ring);
            float part = Math.max(0f, Math.min(1f, (float) (now - t.restAt) / hold));
            if (part > 0.25f) {   // not for an ordinary tap or a moving finger
                float rad = 31 * dp;
                box.set(t.x - rad, t.y - rad, t.x + rad, t.y + rad);
                canvas.drawArc(box, -90f, 360 * part, false, line);
            }
            if (part < 1f) more = true;
        }
        if (more) postInvalidateOnAnimation();
    }
}
