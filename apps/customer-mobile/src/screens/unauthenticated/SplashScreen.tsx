import React, { useEffect } from 'react';

import { LoadingState } from '../../components/LoadingState';
import { useAuthStore } from '../../store/auth-store';

export const SplashScreen: React.FC = () => {
  const restoreSession = useAuthStore((state) => state.restoreSession);

  useEffect(() => {
    const timer = setTimeout(() => {
      restoreSession();
    }, 1500);
    return () => clearTimeout(timer);
  }, [restoreSession]);

  return <LoadingState message="Loading MonieNaija..." />;
};
