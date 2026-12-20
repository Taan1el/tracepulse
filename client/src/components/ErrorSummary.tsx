import { useEffect, useId, useRef } from 'react';

export interface FormError {
  /** The id of the field the message is about. */
  fieldId: string;
  message: string;
}

interface ErrorSummaryProps {
  errors: FormError[];
  /** Goes up on every failed attempt, so the summary takes focus again even when the message is unchanged. */
  attempt: number;
}

/** Lists what went wrong with links to the fields, takes focus, and puts "Error: " in front of the page title while shown. */
export function ErrorSummary({ errors, attempt }: ErrorSummaryProps) {
  const ref = useRef<HTMLDivElement>(null);
  const headingId = useId();
  const showing = errors.length > 0;

  useEffect(() => {
    if (!showing) return;
    ref.current?.focus();
    const title = document.title;
    document.title = `Error: ${title}`;
    return () => { document.title = title; };
  }, [attempt, showing]);

  if (!showing) return null;
  return (
    <div ref={ref} className="error-summary" role="alert" tabIndex={-1} aria-labelledby={headingId}>
      <h3 id={headingId}>There is a problem</h3>
      <ul>
        {errors.map((error) => (
          <li key={`${error.fieldId}-${error.message}`}>
            <a href={`#${error.fieldId}`} onClick={(event) => { event.preventDefault(); document.getElementById(error.fieldId)?.focus(); }}>{error.message}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}
