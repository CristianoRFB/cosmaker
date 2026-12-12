/** Bind the rendered validation message to its field without changing layout. */
export function publicFieldErrorProps(name: string, error?: string) {
  return error ? { 'aria-invalid': true as const, 'aria-describedby': `${name}-error` } : {};
}

/** Run after the error elements render; stay within the submitted form. */
export function focusFirstPublicFieldError(form: HTMLFormElement | null): boolean {
  const field = form?.querySelector<HTMLElement>('input[aria-invalid="true"], select[aria-invalid="true"], textarea[aria-invalid="true"]');
  if (!field) return false;
  field.focus();
  return true;
}
