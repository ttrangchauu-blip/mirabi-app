/**
 * Who sees Thông điệp mỗi ngày: grade 10 and up (grades 10–12, university, adult), as on the backend
 * (backend/app/daily_message.py GRADE_AUDIENCE). Without a grade the entry stays hidden; the backend refuses the others
 * with 403 `daily_message_unavailable` anyway.
 */
export const DAILY_MESSAGE_GRADES = ['grade10', 'grade11', 'grade12', 'university', 'adult'] as const;

export const dailyMessageEligible = (user: { school_grade?: string | null } | null | undefined) =>
  !!user?.school_grade && (DAILY_MESSAGE_GRADES as readonly string[]).includes(user.school_grade);
