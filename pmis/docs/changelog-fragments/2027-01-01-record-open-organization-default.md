## Record opening choice with organization default

### Changed

- A register record opens in the side drawer or on its own full page: the person chooses in Settings > Screens > Records; the organization default is the `record_open` dimension of the appearance profile (migration 202701011605_record_open_pref, Settings > Identity; drawer by default); a person without a personal choice sees the organization default, and a personal choice, including drawer, is stored so it survives an organization default of page. A quick toggle inside the open record switches between the drawer and the full page (and saves the choice); deep links keep their meaning (`?record=` still opens the drawer). The same behaviour on mobile.
