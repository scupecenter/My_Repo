import { api } from '@/api/client';
import { isCollectionPayload } from './gis';
import { outcomeOfError, registerFieldSender, type Sender } from './fieldSync';

/**
 * ISDP-08: the offline sender of a GIS field collection. The queued action id is the
 * client_id, so a replay after a lost answer returns the first collection and never
 * creates a second one; the server re-checks rights, relations and the geofence.
 */
export const GIS_COLLECTION_KIND = 'gis_collection';

export const gisCollectionSender: Sender = async (a) => {
  if (!isCollectionPayload(a.payload)) return { kind: 'refused', reason: 'invalid_payload', message: a.kind };
  try {
    await api.post('/gis/field-collections', { body: a.payload, idempotencyKey: a.id });
    return { kind: 'ok' };
  } catch (e) {
    return outcomeOfError(e);
  }
};

export function registerGisFieldSender(): void {
  registerFieldSender(GIS_COLLECTION_KIND, gisCollectionSender);
}
