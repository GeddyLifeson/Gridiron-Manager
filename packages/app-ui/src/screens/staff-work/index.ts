// Staff work week screen (S3.1.1 week screen, O7.3.1): the task list and the film desk forms for seats below
// coordinator. Registry id `people.staff_work` (route line through the exports integrator).
export {
  StaffWorkScreen, staffWorkRoute, ROWS_PER_PAGE,
  type StaffWorkScreenView, type StaffFormScreenView, type StaffWorkScreenCommand, type StaffHandInResult, type StaffWorkScreenProps,
} from './StaffWorkScreen.tsx';

/** Registry id of the staff work screen. */
export const STAFF_WORK_SCREEN_ID = 'people.staff_work';
