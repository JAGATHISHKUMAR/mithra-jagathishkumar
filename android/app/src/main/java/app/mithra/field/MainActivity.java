package app.mithra.field;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // The work-day recorder (foreground location service), see TrackerPlugin.
        registerPlugin(TrackerPlugin.class);
        registerPlugin(SpeakerPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
