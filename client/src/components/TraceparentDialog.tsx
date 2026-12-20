import React, { useState } from 'react';
import { generateW3CContext, parseTraceparentHeader, type TraceparentResult } from '../services/index.js';
import { parseTraceparent } from '../../../shared/traceparent.js';
import { Modal } from './Modal.js';
import { ErrorSummary, type FormError } from './ErrorSummary.js';

interface TraceparentDialogProps {
  onClose: () => void;
}

const SAMPLE_HEADER = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
const FIELD_ID = 'traceparent-input';
const EMPTY_MESSAGE = 'Enter a traceparent header. Paste one, or choose Generate new context.';
const INVALID_MESSAGE = `This is not a valid traceparent header. Write four parts joined by dashes: a version, a 32-character trace ID, a 16-character parent span ID and flags, for example ${SAMPLE_HEADER}.`;

export const TraceparentDialog: React.FC<TraceparentDialogProps> = ({ onClose }) => {
  const [header, setHeader] = useState(SAMPLE_HEADER);
  const [result, setResult] = useState<TraceparentResult | null>(null);
  const [errors, setErrors] = useState<FormError[]>([]);
  const [attempt, setAttempt] = useState(0);

  const fail = (message: string) => {
    setErrors([{ fieldId: FIELD_ID, message }]);
    setAttempt((count) => count + 1);
    setResult(null);
  };

  // The entered value stays in the field after a failed attempt.
  const parse = async (raw: string) => {
    const value = raw.trim();
    if (!value) { fail(EMPTY_MESSAGE); return; }
    if (!parseTraceparent(value)) { fail(INVALID_MESSAGE); return; }
    try {
      setErrors([]);
      setResult(await parseTraceparentHeader(value));
    } catch (err) {
      fail(err instanceof Error ? err.message : 'The header could not be parsed. Try again in a moment.');
    }
  };

  const generate = async () => {
    try {
      const context = await generateW3CContext();
      setHeader(context.traceparent);
      // Parse the new value directly: state set above is not visible to this call yet.
      await parse(context.traceparent);
    } catch (err) {
      fail(err instanceof Error ? err.message : 'A new context could not be generated. Try again in a moment.');
    }
  };

  return (
    <Modal
      title="Inspect a traceparent header"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={generate}>
            Generate new context
          </button>
          <span className="footer-spacer" />
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn btn-primary" onClick={() => parse(header)}>
            Parse header
          </button>
        </>
      }
    >
      <ErrorSummary errors={errors} attempt={attempt} />

      <p className="modal-lead">
        The W3C <code>traceparent</code> header carries the trace across service boundaries. Paste one to split it into
        its fields and get the header a downstream call would send.
      </p>

      <div className="field">
        <label className="field-label" htmlFor="traceparent-input">Header value</label>
        <input
          id={FIELD_ID}
          type="text"
          className="mono"
          spellCheck={false}
          value={header}
          aria-invalid={errors.length > 0 || undefined}
          aria-describedby={errors.length > 0 ? 'traceparent-error' : undefined}
          onChange={(e) => setHeader(e.target.value)}
        />
        {errors.length > 0 && <p id="traceparent-error" className="field-error">{errors[0].message}</p>}
      </div>

      {result && (
        <dl className="facts result-facts">
          <div className="fact">
            <dt>Version</dt>
            <dd className="mono">{result.parsed.version}</dd>
          </div>
          <div className="fact">
            <dt>Sampling flag</dt>
            <dd className="mono">{result.parsed.traceFlags === '01' ? '01 (sampled)' : `${result.parsed.traceFlags} (not sampled)`}</dd>
          </div>
          <div className="fact fact-wide">
            <dt>Trace ID</dt>
            <dd className="mono id-text">{result.parsed.traceId}</dd>
          </div>
          <div className="fact fact-wide">
            <dt>Parent span ID</dt>
            <dd className="mono id-text">{result.parsed.parentSpanId}</dd>
          </div>
          <div className="fact fact-wide">
            <dt>{`Header for the next call (new span ID ${result.childSpanId})`}</dt>
            <dd className="mono id-text">{result.propagatedHeader}</dd>
          </div>
        </dl>
      )}
    </Modal>
  );
};
