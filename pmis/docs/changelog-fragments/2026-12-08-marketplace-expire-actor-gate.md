## security: marketplace_requests_expire checks for a signed-in person


### Security
- The internal expiry step of the marketplace requests now refuses a session with no signed-in person. The doors that call it are unchanged.
