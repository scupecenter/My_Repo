# Embedded LiveKit and coturn in the Ubuntu installer (99953)

The Ubuntu installer now always installs the embedded call server beside the API: the pinned
livekit-server 1.9.1 program and the coturn TURN relay as systemd services, with the LiveKit key
pair and the TURN shared secret generated once by the installer and kept on every update. Signaling
is proxied by nginx at `/livekit`, the firewall opens the call media and TURN ports, and the offline
bundle carries `bin/livekit-server` plus the coturn package. Enabling calls in
Settings > Connect > Calls is therefore the only step in embedded mode; an external LiveKit Cloud
address, API key and sealed secret can still be chosen there instead. The calls settings page also
gains an audio/video device test (microphone level and camera preview on the admin's own device).
