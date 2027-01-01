package app.mithra.field;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONArray;

/**
 * The bridge between the MITHRA web app and {@link TrackerService}: start and stop the work-day recorder, read its
 * state, and hand over the positions waiting on the phone (for builds with no server address).
 */
@CapacitorPlugin(
    name = "MithraTracker",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "notifications", strings = { "android.permission.POST_NOTIFICATIONS" })
    }
)
public class TrackerPlugin extends Plugin {

    /** The InTouch SDK remembers that it was on: with no day open, make sure it is off. */
    @Override
    public void load() {
        if (TrackerService.prefs(getContext()).getString("dayId", null) == null) Intouch.stop();
    }

    @PluginMethod
    public void start(PluginCall call) {
        String dayId = call.getString("dayId");
        if (dayId == null || dayId.isEmpty()) {
            call.reject("dayId is required");
            return;
        }
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "afterLocation");
            return;
        }
        afterLocation(call);
    }

    @PermissionCallback
    private void afterLocation(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            call.resolve(state("denied"));
            return;
        }
        // Android 13+: the "On duty" notification needs this; without it the service still runs, unseen in the shade.
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") == PermissionState.PROMPT) {
            requestPermissionForAlias("notifications", call, "launch");
            return;
        }
        launch(call);
    }

    @PermissionCallback
    private void launch(PluginCall call) {
        String dayId = call.getString("dayId");
        String previous = TrackerService.prefs(getContext()).getString("dayId", null);
        if (previous != null && !previous.equals(dayId)) TrackerService.writeQueue(getContext(), new JSONArray());
        TrackerService.prefs(getContext())
            .edit()
            .putString("dayId", dayId)
            .putString("apiBase", call.getString("apiBase", ""))
            .putString("token", call.getString("token", ""))
            .putLong("intervalMs", call.getInt("intervalMs", 30_000))
            .apply();
        try {
            ContextCompat.startForegroundService(getContext(), new Intent(getContext(), TrackerService.class));
        } catch (Exception e) {
            call.reject("Could not start recording: " + e.getMessage());
            return;
        }
        JSObject s = state("granted");
        s.put("running", true);
        s.put("dayId", dayId);
        call.resolve(s);
    }

    /**
     * Whether this APK was built with google-services.json (Firebase). Without it, registering for push would
     * fail, so the app does not offer push. Set by build.gradle as the resource bool mithra_fcm.
     */
    @PluginMethod
    public void pushAvailable(PluginCall call) {
        int id = getContext().getResources().getIdentifier("mithra_fcm", "bool", getContext().getPackageName());
        JSObject r = new JSObject();
        r.put("available", id != 0 && getContext().getResources().getBoolean(id));
        call.resolve(r);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        TrackerService.finish(getContext());
        call.resolve(state(permission()));
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(state(permission()));
    }

    /** Hand the waiting positions to the app (which sends them) and forget them here. */
    @PluginMethod
    public void drain(PluginCall call) {
        JSONArray q = TrackerService.readQueue(getContext());
        TrackerService.writeQueue(getContext(), new JSONArray());
        JSObject out = new JSObject();
        out.put("dayId", TrackerService.prefs(getContext()).getString("dayId", null));
        try {
            out.put("points", JSArray.from(toArray(q)));
        } catch (Exception e) {
            out.put("points", new JSArray());
        }
        call.resolve(out);
    }

    private static Object[] toArray(JSONArray q) {
        Object[] a = new Object[q.length()];
        for (int i = 0; i < q.length(); i++) a[i] = q.opt(i);
        return a;
    }

    private String permission() {
        PermissionState p = getPermissionState("location");
        return p == PermissionState.GRANTED ? "granted" : p == PermissionState.DENIED ? "denied" : "prompt";
    }

    private JSObject state(String permission) {
        JSObject s = new JSObject();
        s.put("running", TrackerService.running);
        s.put("queued", TrackerService.queued(getContext()));
        s.put("lastFixAt", TrackerService.lastFixAt == 0 ? null : TrackerService.lastFixAt);
        s.put("dayId", TrackerService.prefs(getContext()).getString("dayId", null));
        s.put("permission", permission);
        s.put("intouch", Intouch.state);
        return s;
    }
}
