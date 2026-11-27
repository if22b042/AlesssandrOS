package app.alessandros.phone

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // Plugins must be registered before super.onCreate().
        registerPlugin(AosAlarmPlugin::class.java)
        registerPlugin(AosUsagePlugin::class.java)
        registerPlugin(AosSyncPlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
