import { useEffect, useState } from 'react';
import { api } from '../api';
import { errorMessage } from '../utils';

export interface ArtifactBlobState {
  url: string | null;
  loading: boolean;
  error: string | null;
}

/** Fetches an authenticated artifact and exposes it as a revocable blob URL. */
export function useArtifactBlob(artifactId: string | null): ArtifactBlobState {
  const [state, setState] = useState<ArtifactBlobState>({ url: null, loading: false, error: null });

  useEffect(() => {
    if (!artifactId) {
      setState({ url: null, loading: false, error: null });
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setState({ url: null, loading: true, error: null });
    api
      .fetchArtifactBlob(artifactId)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setState({ url: objectUrl, loading: false, error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ url: null, loading: false, error: errorMessage(err) });
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [artifactId]);

  return state;
}
