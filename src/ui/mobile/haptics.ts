import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

const quiet = (p: Promise<void>) => void p.catch(() => undefined);
export const tapHaptic = () => quiet(Haptics.impact({ style: ImpactStyle.Light }));
export const doneHaptic = () => quiet(Haptics.notification({ type: NotificationType.Success }));
