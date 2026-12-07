let lockCount = 0;
let originalOverflow = '';

export function lockBodyScroll() {
  const body = document.body;
  if (lockCount === 0) {
    originalOverflow = body.style.overflow;
    body.style.overflow = 'hidden';
  }
  lockCount += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    lockCount -= 1;
    if (lockCount === 0) {
      body.style.overflow = originalOverflow;
      originalOverflow = '';
    }
  };
}
