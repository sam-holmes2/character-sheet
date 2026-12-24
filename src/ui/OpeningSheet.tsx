import { useEffect, useState } from 'react';

const TOO_LONG_MS = 10_000;

/** Stands in for the app until the saved sheet is in. Storage can hang without failing, so there is a way out. */
export function OpeningSheet() {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setStuck(true), TOO_LONG_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <main className="cs-opening" role="status">
      <p>Opening your sheet…</p>
      {stuck && (
        <>
          <p>This is taking longer than it should. What was saved has not been changed. If trying again does not help, close the app fully and open it again.</p>
          <button type="button" className="cs-btn cs-btn-gold" onClick={() => window.location.reload()}>Try again</button>
        </>
      )}
    </main>
  );
}
