package app.workspace.connect;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import app.workspace.connect.calls.NativeCallsPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeCallsPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
