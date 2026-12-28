import * as HeroIcons from '@heroicons/react/24/outline';
import { registerIcon } from 'ehi/register';

type RegisteredIcon = Parameters<typeof registerIcon>[1];

for (const [name, icon] of Object.entries(HeroIcons)) {
  if (name.endsWith('Icon')) {
    registerIcon(name.slice(0, -4), icon as RegisteredIcon);
  }
}
