// Encode individual segments so that folder names can contain spaces, # or %.
export function assetUrl(filePath: string) {
  const path = filePath.replaceAll('\\', '/');
  const prefix = path.startsWith('/') ? 'file://' : 'file:///';
  return (
    prefix +
    path
      .split('/')
      .map((part, i) => (i === 0 ? part : encodeURIComponent(part)))
      .join('/')
  );
}
