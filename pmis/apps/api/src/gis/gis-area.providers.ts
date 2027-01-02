import { MapsGoogleController } from '../maps/maps-google.controller';
import { MapsGoogleService } from '../maps/maps-google.service';
import { WeatherController } from '../weather/weather.controller';
import { WeatherService } from '../weather/weather.service';
import { GisController } from './gis.controller';
import { GisService } from './gis.service';

/** Map area wiring (app.module import ceiling): GIS network layer (12308),
 * Google Maps settings option (9635) and weather (2770) register through this list. */
export const GIS_AREA_CONTROLLERS = [WeatherController, MapsGoogleController, GisController];
export const GIS_AREA_PROVIDERS = [WeatherService, MapsGoogleService, GisService];
