import { useEffect, useState } from 'react';
import { api } from './api';
import type { AnnouncementState, CampusAnnouncement } from './types';

const emptyState: AnnouncementState = { notices: [], pending: null, requested: null };

export function useAnnouncements(enabled: boolean, overview: boolean) {
  const [state, setState] = useState<AnnouncementState>(emptyState);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let receivedUpdate = false;
    const unsubscribe = api.onAnnouncements(value => {
      receivedUpdate = true;
      if (active) setState(value);
    });
    void api.getAnnouncementState({}).then(value => {
      if (active && !receivedUpdate && value) setState(value);
    }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, [enabled]);

  useEffect(() => {
    if (enabled && overview) void api.refreshAnnouncements().catch(() => {});
  }, [enabled, overview]);

  function acknowledge(item: CampusAnnouncement) {
    void api.acknowledgeAnnouncement(item.id, item.revision).catch(() => {});
  }

  return { ...state, acknowledge };
}
