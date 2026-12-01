# Barcode and serial scan in the Warehouse (web only, no migration, no contract change)

A "Scan" button reads a barcode, a QR code or a serial label with the phone or laptop camera and puts the text in the field next to it.

- **Where.** Warehouse > Items and Warehouse > Stock: the scan fills the search box, so the list shows the item with that code. Quarantine exit dialog: the scan adds a serial number as a new line of the serial list (a serial already in the list is not added twice).
- **How it reads.** The browser's own barcode reader (Chrome, Edge and Android browsers). The image is read on the device; nothing is stored or sent. In a browser without that reader (for example Safari), the button opens a message that says so and the person types the code.
- **Hardware scanners.** A scanner that types like a keyboard already works in every field; nothing to set up.
- **Camera.** The browser asks for permission once. If it is refused or there is no camera, the dialog says so.
- **Rights and data.** No new right, setting, table or route. What the scan finds is only text in a field; the existing checks (item search, serial rules of the database) apply as if it had been typed.
- **Accessibility.** The button has a hover hint and an accessible name; the dialog closes with its Close button.
