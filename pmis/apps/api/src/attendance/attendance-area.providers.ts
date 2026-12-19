import { EhsPtwController } from '../dashboard/ehs-ptw.controller';
import { AttendanceController } from './attendance.controller';
import { AttendanceFieldLinkController } from './attendance-field-link.controller';
import { AttendanceFieldLinkService } from './attendance-field-link.service';
import { AttendanceService } from './attendance.service';

/** Attendance area wiring (app.module import ceiling): attendance, the field
 * link (9957 ISDP-07) and the EHS/PTW card (4136 ISDP-06) register here. */
export const ATTENDANCE_AREA_CONTROLLERS = [AttendanceController, AttendanceFieldLinkController, EhsPtwController];
export const ATTENDANCE_AREA_PROVIDERS = [AttendanceService, AttendanceFieldLinkService];
