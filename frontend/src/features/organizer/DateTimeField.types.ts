import type { Ref } from 'react';

export interface FocusHandle {
  focus(): void;
}

export interface DateTimeFieldProps {
  label: string;
  /** "YYYY-MM-DDTHH:mm" (local), or '' when empty/invalid. */
  value: string;
  onChange: (v: string) => void;
  error?: string;
  testID?: string;
  required?: boolean;
  /** Lets the form move focus to the field on validation errors. */
  ref?: Ref<FocusHandle>;
}
