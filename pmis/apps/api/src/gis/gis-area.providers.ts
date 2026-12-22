import { MapsGoogleController } from '../maps/maps-google.controller';
import { MapsGoogleSettingsController } from '../settings/maps-google-settings.controller';
import { MapsGoogleService } from '../maps/maps-google.service';
import { WeatherController } from '../weather/weather.controller';
import { WeatherSettingsController } from '../settings/weather-settings.controller';
import { WeatherService } from '../weather/weather.service';
import { GisController } from './gis.controller';
import { GisService } from './gis.service';

/** Map area wiring (app.module import ceiling): GIS network layer (12308),
 * Google Maps settings option (9635) and weather (2770) register through this list. */
export const GIS_AREA_CONTROLLERS = [WeatherSettingsController, WeatherController, MapsGoogleSettingsController, MapsGoogleController, GisController];
export const GIS_AREA_PROVIDERS = [WeatherService, MapsGoogleService, GisService];
