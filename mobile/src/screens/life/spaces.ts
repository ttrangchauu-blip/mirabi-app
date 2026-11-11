/** The places of Cuộc sống Mirabi. Moving between them is the only navigation inside the tab. Tinh thần ('spirit') is
 * there only for users who have Thông điệp mỗi ngày (grade 10 and up): see `spacesFor`. */
export type LifeSpace = 'home' | 'garden' | 'explore' | 'friends' | 'spirit';

export const SPACES: readonly { id: LifeSpace; label: string; title: string }[] = [
  { id: 'home', label: 'Nhà', title: 'Nhà của pet' },
  { id: 'garden', label: 'Vườn', title: 'Vườn nhà' },
  { id: 'explore', label: 'Khám phá', title: 'Khám phá' },
  { id: 'friends', label: 'Bạn bè', title: 'Bạn bè' },
  { id: 'spirit', label: 'Tinh thần', title: 'Tinh thần' },
] as const;

/** The places this user has: everyone has the first four; Tinh thần comes with Thông điệp mỗi ngày. */
export const spacesFor = (spirit: boolean) => SPACES.filter((x) => spirit || x.id !== 'spirit');

/** What the switcher (a small floating dock) takes under the safe area: every space starts its own content below this, so the
 * places themselves get the screen; each place still takes a 44-point touch with its hit slop. */
export const SWITCHER_HEIGHT = 38;
export const SWITCHER_TOP = 6;
export const lifeTop = (insetTop: number) => insetTop + SWITCHER_TOP + SWITCHER_HEIGHT;
