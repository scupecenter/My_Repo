import { GisController } from './gis.controller';
import { GisService } from './gis.service';

/** GIS network layer wiring (12308). The Google Maps settings option (9635)
 * and weather (2770) controllers/services register in app.module.ts through
 * their owning maps/weather/settings modules, so gis imports no other area. */
export const GIS_AREA_CONTROLLERS = [GisController];
export const GIS_AREA_PROVIDERS = [GisService];
