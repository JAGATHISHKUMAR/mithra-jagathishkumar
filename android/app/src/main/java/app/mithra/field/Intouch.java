package app.mithra.field;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.core.content.ContextCompat;
import com.mappls.sdk.intouch.InTouch;
import com.mappls.sdk.intouch.callbacks.IAuthListener;
import com.mappls.sdk.services.account.MapplsAccountManager;
import com.mappls.sdk.tracking.CustomConfig;
import com.mappls.sdk.tracking.TrackingStateObserver;
import com.mappls.sdk.tracking.utils.TrackingError;

/**
 * Mappls InTouch, next to MITHRA's own work-day recorder ({@link TrackerService}): for organisations that use it, the
 * phone's position also goes to the InTouch dashboard, between Start day and End day only.
 *
 * - The client ID and secret come from the MITHRA server while a day is open. They are kept in memory only: never in
 *   the APK, in this app's storage, in the web page or in the log.
 * - The phone is known to InTouch by MITHRA's user id, not by the person's name.
 * - It runs in the SDK's driving mode, the one that needs no more than the location permission MITHRA already asks for.
 * - If InTouch fails, MITHRA's own recording, distance and claims carry on as usual.
 */
final class Intouch {

    /** off, starting, on or error: shown on the work-day card. */
    static volatile String state = "off";

    private static final String TAG = "MithraIntouch";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static boolean listening = false;

    private Intouch() {}

    /** Start sharing for this day. Safe to call again: nothing happens while it is starting or on. */
    static void start(Context context, String dayId, String clientId, String clientSecret, String device) {
        Context app = context.getApplicationContext();
        MAIN.post(() -> {
            if (state.equals("starting") || state.equals("on") || !isOpen(app, dayId)) return;
            if (ContextCompat.checkSelfPermission(app, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                state = "error";
                return;
            }
            state = "starting";
            try {
                listen();
                MapplsAccountManager.getInstance().setAtlasClientId(clientId);
                MapplsAccountManager.getInstance().setAtlasClientSecret(clientSecret);
                new CustomConfig.Builder(app)
                    .isDrivingMode(true)
                    .setTimeWhileMovingInSec(30)
                    .setEnableAutoStartTracking(false)
                    .setEnableRequestPermissionIfMissing(false)
                    .setIsPhoneStateListenerRequired(false)
                    .build();
                InTouch.initialize(device, device, new IAuthListener() {
                    @Override
                    public void onSuccess(Long id) {
                        MAIN.post(() -> begin(app, dayId));
                    }

                    @Override
                    public void onError(String reason, String identifier, String description) {
                        Log.w(TAG, "InTouch sign-in failed: " + reason + " / " + identifier + " / " + description);
                        state = "error";
                    }
                });
            } catch (Exception e) {
                state = "error";
            }
        });
    }

    private static void begin(Context app, String dayId) {
        // The day may have ended while InTouch was signing in.
        if (!isOpen(app, dayId)) {
            state = "off";
            return;
        }
        try {
            InTouch.addNotificationIconsAndTitle(
                android.R.drawable.ic_menu_mylocation,
                android.R.drawable.ic_menu_mylocation,
                "MITHRA: shared with Mappls InTouch",
                "Your location is shared until you end your day."
            );
            InTouch.startTracking();
        } catch (Exception e) {
            state = "error";
        }
    }

    /** End of the day. The SDK remembers that it was on, also after a restart, so this asks it and not only `state`. */
    static void stop() {
        MAIN.post(() -> {
            state = "off";
            try {
                if (InTouch.isRunning()) InTouch.stopTracking();
            } catch (Exception e) {
                // Not started: nothing to stop.
            }
        });
    }

    private static boolean isOpen(Context app, String dayId) {
        return dayId != null && dayId.equals(TrackerService.prefs(app).getString("dayId", null));
    }

    private static void listen() {
        if (listening) return;
        listening = true;
        InTouch.addTrackingStateListener(new TrackingStateObserver.OnTrackingStateChangeListener() {
            @Override
            public void onTrackingStart() {
                state = "on";
            }

            @Override
            public void onTrackingStop() {
                state = "off";
            }

            @Override
            public void onError(TrackingError error) {
                Log.w(TAG, "InTouch tracking failed: " + error.getCode() + " / " + error.getMessage());
                state = "error";
            }
        });
    }
}
