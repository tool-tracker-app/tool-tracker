import type { Studio } from './kit';
export function controls(s: Studio) {
  const { app } = s;
  const button = (name: string) => app.getByRole('button', { name, exact: true });
  const dialog = (name: string) => app.getByRole('dialog', { name, exact: true });
  const field = (name: string) => app.getByLabel(name, { exact: true });
  const link = (name: string) => app.getByRole('link', { name, exact: true });
  const tab = (name: string) => app.getByRole('tab', { name, exact: true });
  const photo = (name: string) =>
    s.attach(button('Tool photo'), field('Tool photo'), 'tutorials/photos/' + name + '.jpg');
  return { app, button, dialog, field, link, tab, photo };
}
