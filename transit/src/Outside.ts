import { createContext, useContext } from 'react';

/** What the rest of the app can do with a trip. Without it (the preview) only sharing and saving work. */
export type Outside = {
  /** `remindAt` in Unix seconds. */
  addTask(task: { title: string; notes: string; day: string; remindAt?: number }): Promise<void>;
  addNote(note: { title: string; body: string }): Promise<void>;
  /** Returns false when the time has passed. */
  addAlarm(alarm: { label: string; at: number }): Promise<boolean>;
  /** The saved trips or the places changed, so the morning lines may change too. */
  changed(): void;
};
export const OutsideContext = createContext<Outside | undefined>(undefined);
export const useOutside = () => useContext(OutsideContext);
