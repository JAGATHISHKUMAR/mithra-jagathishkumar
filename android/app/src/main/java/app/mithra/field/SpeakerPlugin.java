package app.mithra.field;

import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;

/** Reads the guided report's questions aloud with the phone's own text-to-speech voices. The WebView has none. */
@CapacitorPlugin(name = "MithraSpeaker")
public class SpeakerPlugin extends Plugin {

    private TextToSpeech tts;
    private boolean ready;
    private PluginCall current;
    private PluginCall waiting;

    @PluginMethod
    public synchronized void speak(PluginCall call) {
        if (tts == null) {
            waiting = call;
            tts = new TextToSpeech(getContext(), status -> started(status));
        } else if (ready) {
            say(call);
        } else {
            answer(waiting, false);
            waiting = call;
        }
    }

    @PluginMethod
    public synchronized void stop(PluginCall call) {
        if (tts != null) tts.stop();
        finish(false);
        call.resolve();
    }

    private synchronized void started(int status) {
        PluginCall call = waiting;
        waiting = null;
        if (status != TextToSpeech.SUCCESS) {
            tts = null;
            answer(call, false);
            return;
        }
        ready = true;
        tts.setOnUtteranceProgressListener(
            new UtteranceProgressListener() {
                @Override
                public void onStart(String id) {}

                @Override
                public void onDone(String id) {
                    finish(true);
                }

                @Override
                public void onError(String id) {
                    finish(false);
                }
            }
        );
        if (call != null) say(call);
    }

    private synchronized void say(PluginCall call) {
        finish(false);
        Locale locale = Locale.forLanguageTag(call.getString("lang", "en-IN"));
        if (tts.setLanguage(locale) < TextToSpeech.LANG_AVAILABLE) {
            answer(call, false);
            return;
        }
        current = call;
        if (tts.speak(call.getString("text", ""), TextToSpeech.QUEUE_FLUSH, null, call.getCallbackId()) != TextToSpeech.SUCCESS) finish(false);
    }

    private synchronized void finish(boolean spoken) {
        answer(current, spoken);
        current = null;
    }

    private static void answer(PluginCall call, boolean spoken) {
        if (call == null) return;
        JSObject r = new JSObject();
        r.put("spoken", spoken);
        call.resolve(r);
    }

    @Override
    protected synchronized void handleOnDestroy() {
        if (tts != null) tts.shutdown();
        tts = null;
    }
}
