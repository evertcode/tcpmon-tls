// The Content-Security-Policy forbids inline style attributes, so elements that start hidden are
// marked with data-hidden-on-load (hidden by app.css). Convert the marker into an inline
// display:none through the CSSOM, which the policy allows, so the existing
// show/hide logic (style.display = '' | 'flex' | 'none') keeps working unchanged.
function applyInitialVisibility(root) {
  root.querySelectorAll('[data-hidden-on-load]').forEach((element) => {
    element.style.display = 'none';
    element.removeAttribute('data-hidden-on-load');
  });
}

applyInitialVisibility(document);
