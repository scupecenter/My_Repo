## Faster screens, fewer duplicate requests

### Changed
- Simultaneous identical read requests share one network request, and an old search or filter is cancelled when a new one is typed so only the latest result arrives, with no general caching of responses.
- Main screens appear with a fixed-size skeleton during loading instead of a blank page, and non-critical images load when needed while critical ones stay immediate, with smaller modern formats when available and automatic fallback to the original.

Safe fallback completed: a failed lazy route chunk shows the fixed-size error state with a reload retry instead of a blank page; critical images are high priority, and a failed image variant drops its picture sources so the fallback image actually shows.
