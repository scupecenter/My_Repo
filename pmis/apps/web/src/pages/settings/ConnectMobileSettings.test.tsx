import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { SettingsRoutes } from './Settings';
import { mobileInstallUrl } from '@/api/mobileApp';

const render = () =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>,
    { route: '/admin/settings/connect/mobile' });

/** Connect Mobile (9732): the one settings screen carries the full contract, off by default. */
describe('Connect Mobile settings', () => {
  it('shows every contract section with safe defaults and saves edits with a reason', async () => {
    const user = userEvent.setup();
    await signIn('pm');
    render();
    expect(await screen.findByTestId('page-connect-mobile-settings')).toBeInTheDocument();
    for (const section of ['general', 'distribution', 'auth', 'offline', 'connect', 'employee', 'interfaces', 'notifications', 'capture', 'location', 'accessibility', 'lifecycle', 'bearer', 'attendance', 'branding', 'release']) {
      expect(screen.getByTestId(`cmset-section-${section}`)).toBeInTheDocument();
    }
    // Off by default: the app, external channels, location tracking, bearer scope.
    expect(screen.getByTestId('cmset-f-enabled')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-killSwitch')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-connect-whatsappEnabled')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-connect-smsEnabled')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-connect-telegramEnabled')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-bearer-writeScopeEnabled')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-release-android-signingEnabled')).not.toBeChecked();
    // White-label identity is off by default with empty names/colours.
    expect(screen.getByTestId('cmset-f-branding-enabled')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-branding-appNameEn')).toHaveValue('');
    expect(screen.getByTestId('cmset-f-branding-appNameAr')).toHaveValue('');
    expect(screen.getByTestId('cmset-f-branding-primaryColor')).toHaveValue('');
    expect(screen.getByTestId('cmset-f-branding-statusBarStyle')).toHaveValue('default');
    // Signing-key generation is off by default and its panel stays hidden until saved on.
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-enabled')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-keySizeBits')).toHaveValue('4096');
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-validityYears')).toHaveValue(25);
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-notifyOnGenerate')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-lastGeneratedAt')).toHaveValue('');
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-lastGeneratedAt')).toBeDisabled();
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-lastFingerprint')).toHaveValue('');
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-lastFingerprint')).toBeDisabled();
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-lastSerial')).toHaveValue('');
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-lastSerial')).toBeDisabled();
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-source')).toHaveValue('');
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-source')).toBeDisabled();
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-persisted')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-persisted')).toBeDisabled();
    expect(screen.queryByTestId('cmset-keygen')).not.toBeInTheDocument();
    // Push keys, google-services.json and iOS signing are entered from this screen, OFF by default.
    expect(screen.getByTestId('cmset-pushkeys')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-pushkeys-apns-value')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-pushkeys-fcm-value')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-pushkeys-google-value')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-f-notifications-googleServices-configured')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-notifications-googleServices-configured')).toBeDisabled();
    expect(screen.getByTestId('cmset-iossign')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-iossign-cert-file')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-iossign-profile-file')).toBeInTheDocument();
    expect(await screen.findByTestId('cmset-build')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-build-token')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-test-apns')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-test-build')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-f-release-ios-signingEnabled')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-release-ios-signingStyle')).toHaveValue('manual');
    expect(screen.getByTestId('cmset-f-release-ios-certificate-configured')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-release-ios-certificate-configured')).toBeDisabled();
    expect(screen.getByTestId('cmset-f-release-ios-provisioningProfile-configured')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-release-marketplace-androidState')).toHaveValue('test');
    expect(screen.getByTestId('cmset-f-release-marketplace-iosState')).toHaveValue('built');
    expect(screen.getByTestId('cmset-f-location-trackingMode')).toHaveValue('off');
    // Role interfaces (decision 557): all four off by default, start routes per role.
    for (const role of ['field', 'contractor', 'reviewer', 'executive']) {
      expect(screen.getByTestId(`cmset-f-interfaces-${role}-enabled`)).not.toBeChecked();
    }
    expect(screen.getByTestId('cmset-f-interfaces-field-startRoute')).toHaveValue('/field');
    expect(screen.getByTestId('cmset-f-interfaces-contractor-startRoute')).toHaveValue('/portal');
    expect(screen.getByTestId('cmset-f-interfaces-reviewer-startRoute')).toHaveValue('/approvals');
    expect(screen.getByTestId('cmset-f-interfaces-executive-startRoute')).toHaveValue('/dashboard');
    expect(screen.getByTestId('cmset-f-interfaces-field-tabOrder')).toHaveValue('field, my_work, sites, inbox');
    expect(screen.getByTestId('cmset-f-interfaces-executive-executivePulse')).toBeChecked();
    // Higher-role data is locked off on every lower interface.
    for (const role of ['field', 'contractor', 'reviewer']) {
      expect(screen.getByTestId(`cmset-f-interfaces-${role}-executivePulse`)).not.toBeChecked();
      expect(screen.getByTestId(`cmset-f-interfaces-${role}-executivePulse`)).toBeDisabled();
    }
    expect(screen.getByTestId('cmset-f-interfaces-field-geofenceQcEnabled')).toBeChecked();
    expect(screen.getByTestId('cmset-f-interfaces-field-offlineEnabled')).toBeChecked();
    expect(screen.getByTestId('cmset-f-interfaces-reviewer-offlineEnabled')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-interfaces-reviewer-offlineEnabled')).toBeDisabled();
    expect(screen.getByTestId('cmset-f-attendance-enabled')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-attendance-offSiteClockEnabled')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-attendance-radiusM')).toHaveValue(50);
    expect(screen.getByTestId('cmset-f-attendance-accuracyThresholdM')).toHaveValue(100);
    expect(screen.getByTestId('cmset-f-attendance-auditTrailEnabled')).toBeChecked();
    expect(screen.getByTestId('cmset-f-attendance-auditTrailEnabled')).toBeDisabled();
    // One Capacitor wrapper, both platforms, marketplace cards and bundle id.
    expect(screen.getByTestId('cmset-f-distribution-wrapper')).toHaveValue('capacitor');
    expect(screen.getByTestId('cmset-f-distribution-wrapper')).toBeDisabled();
    expect(screen.getByTestId('cmset-f-distribution-androidCapacitor')).toBeChecked();
    expect(screen.getByTestId('cmset-f-distribution-iosCapacitor')).toBeChecked();
    expect(screen.getByTestId('cmset-f-distribution-androidCardKey')).toHaveValue('mobile:connect-mobile-android');
    expect(screen.getByTestId('cmset-f-distribution-iosCardKey')).toHaveValue('mobile:connect-mobile-ios');
    expect(screen.getByTestId('cmset-f-distribution-bundleId')).toHaveValue('app.workspace.connect');
    expect(screen.getByTestId('mobile-app-android')).toHaveTextContent('mobile:connect-mobile-android');
    expect(screen.getByTestId('mobile-app-ios')).toHaveTextContent('mobile:connect-mobile-ios');
    // No published release in the mock: no install QR yet.
    expect(screen.queryByTestId('mobile-app-android-qr')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mobile-app-ios-qr')).not.toBeInTheDocument();
    // Locked invariants.
    expect(screen.getByTestId('cmset-f-offline-approvalsOnlineOnly')).toBeChecked();
    expect(screen.getByTestId('cmset-f-offline-approvalsOnlineOnly')).toBeDisabled();
    // Offline conflict rule defaults: manual review, no auto-resolve, both kept, notified.
    expect(screen.getByTestId('cmset-f-offline-conflictRule-rule')).toHaveValue('manual_review');
    expect(screen.getByTestId('cmset-f-offline-conflictRule-autoResolve')).not.toBeChecked();
    expect(screen.getByTestId('cmset-f-offline-conflictRule-keepBothVersions')).toBeChecked();
    expect(screen.getByTestId('cmset-f-offline-conflictRule-notifyOnConflict')).toBeChecked();
    expect(screen.getByTestId('cmset-f-notifications-pushPayloadIdsOnly')).toBeDisabled();
    expect(screen.getByTestId('cmset-f-notifications-centralUnitTopics')).toBeDisabled();
    // Links to the owning units, not duplicates.
    expect(screen.getByTestId('cmset-link-marketplace')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-link-notifications')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-link-push')).toBeInTheDocument();

    await user.click(screen.getByTestId('cmset-f-enabled'));
    await user.click(screen.getByTestId('cmset-f-connect-whatsappEnabled'));
    await pickSelect(user, screen.getByTestId('cmset-f-location-trackingMode'), 'check_in');
    expect(screen.getByTestId('cmset-save')).toBeEnabled();
    await user.click(screen.getByTestId('cmset-save'));
    expect(await screen.findByTestId('cmset-dialog')).toBeInTheDocument();
    await user.type(screen.getByTestId('cmset-dialog-reason'), 'Enable Connect Mobile with WhatsApp');
    await user.click(screen.getByTestId('cmset-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('cmset-dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('cmset-f-enabled')).toBeChecked();
    expect(screen.getByTestId('cmset-f-connect-whatsappEnabled')).toBeChecked();
    expect(screen.getByTestId('cmset-f-location-trackingMode')).toHaveValue('check_in');
    expect(screen.getByTestId('cmset-updated')).not.toHaveTextContent('Never changed');
  });

  it('read-only for a caller without the admin.settings right', async () => {
    await signIn('engineer');
    render();
    expect(await screen.findByTestId('page-connect-mobile-settings')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-f-enabled')).toBeDisabled();
    expect(screen.getByTestId('cmset-f-connect-chatEnabled')).toBeDisabled();
    expect(screen.getByTestId('cmset-f-auth-maxDevicesPerUser')).toBeDisabled();
    expect(screen.getByTestId('cmset-f-release-android-keyGeneration-enabled')).toBeDisabled();
    expect(screen.queryByTestId('cmset-keygen')).not.toBeInTheDocument();
    expect(screen.getByTestId('cmset-readonly')).toBeInTheDocument();
  });
});

describe('mobile install link (QR target)', () => {
  it('points at the system App Marketplace download door, never an external store', () => {
    expect(mobileInstallUrl('android', 'https://pmis.example.test')).toMatch(/\/api\/v1\/connect-mobile\/app-releases\/android\/download$/);
    expect(mobileInstallUrl('ios', 'https://pmis.example.test')).toMatch(/\/api\/v1\/connect-mobile\/app-releases\/ios\/download$/);
    expect(mobileInstallUrl('android', 'https://pmis.example.test')).not.toMatch(/play\.google|apps\.apple/);
  });
});
