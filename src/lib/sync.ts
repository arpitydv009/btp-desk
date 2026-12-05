import { supabase } from './supabase';
import * as db from './db';
import type { Photographer, Student } from './types';


function isNetworkError(message: string): boolean {
  return !navigator.onLine || /failed to fetch|network|load failed|fetch/i.test(message);
}

export async function refreshReferenceData(): Promise<void> {

        }
      }

      });


      });
        sync_status: offline ? 'pending' : 'failed',
      });
    }
  }
}

let running: Promise<void> | null = null;

  if (running) return running;
  running = (async () => {
    try {
      if ('locks' in navigator) {
      } else {
      }
    } finally {
      running = null;
    }
  })();
  return running;
}

  }
}

/** Automatic retries: every 20 s, and immediately when the connection returns. */
  const tick = () => {
  };
  tick();
  const id = window.setInterval(tick, 20_000);
  window.addEventListener('online', tick);
  return () => {
    window.clearInterval(id);
    window.removeEventListener('online', tick);
  };
}
