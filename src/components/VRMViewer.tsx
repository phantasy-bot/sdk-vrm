import React, {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { VRMManager, VRMManagerConfig } from '../core/VRMManager';
import { VRM } from '@pixiv/three-vrm';

export interface VRMViewerProps extends Omit<VRMManagerConfig, 'container'> {
  className?: string;
  style?: React.CSSProperties;
  onLoad?: (vrm: VRM) => void;
  onError?: (error: Error) => void;
  onProgress?: (progress: number) => void;
  children?: React.ReactNode;
}

export interface VRMViewerHandle {
  getManager: () => VRMManager | null;
  getVRM: () => VRM | null;
}

const VRMManagerContext = createContext<VRMManager | null>(null);

export const VRMViewer = forwardRef<VRMViewerHandle, VRMViewerProps>(
  function VRMViewer(
    {
      className,
      style,
      onLoad,
      onError,
      onProgress,
      children,
      vrmUrl,
      enableGrid,
      autoLoad = true,
      ...restConfig
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const managerRef = useRef<VRMManager | null>(null);
    const [manager, setManager] = useState<VRMManager | null>(null);
    const [loading, setLoading] = useState(Boolean(vrmUrl && autoLoad));
    const [loadingProgress, setLoadingProgress] = useState(0);
    const [error, setError] = useState<Error | null>(null);

    const callbacksRef = useRef({ onLoad, onError, onProgress });
    callbacksRef.current = { onLoad, onError, onProgress };

    const initialConfigRef = useRef({ ...restConfig, enableGrid });

    useEffect(() => {
      if (!containerRef.current) return;

      let active = true;
      const instance = new VRMManager({
        ...initialConfigRef.current,
        container: containerRef.current,
        autoLoad: false,
      });

      managerRef.current = instance;
      setManager(instance);

      const handleLoaded = ({ vrm }: { vrm: VRM }) => {
        if (!active) return;
        setLoading(false);
        setError(null);
        callbacksRef.current.onLoad?.(vrm);
      };

      const handleLoading = ({ progress }: { progress: number }) => {
        if (!active) return;
        setLoadingProgress(progress);
        callbacksRef.current.onProgress?.(progress);
      };

      const handleError = ({ error: err }: { error: Error }) => {
        if (!active) return;
        setLoading(false);
        setError(err);
        callbacksRef.current.onError?.(err);
      };

      instance.on('loaded', handleLoaded);
      instance.on('loading', handleLoading);
      instance.on('error', handleError);

      return () => {
        active = false;
        instance.off('loaded', handleLoaded);
        instance.off('loading', handleLoading);
        instance.off('error', handleError);
        instance.dispose();
        managerRef.current = null;
        setManager(null);
      };
    }, []);

    useEffect(() => {
      if (!manager) return;
      if (enableGrid !== undefined) {
        manager.scene.showGrid(enableGrid);
      }
    }, [manager, enableGrid]);

    useEffect(() => {
      if (!manager || !vrmUrl || !autoLoad) return;
      if (vrmUrl === manager.getCurrentVrmUrl()) return;

      setLoading(true);
      setError(null);
      void manager.loadVRM(vrmUrl).catch(() => {
        // Error state is handled via the 'error' event listener.
      });
    }, [manager, vrmUrl, autoLoad]);

    useImperativeHandle(
      ref,
      () => ({
        getManager: () => managerRef.current,
        getVRM: () => managerRef.current?.getVRM() ?? null,
      }),
      []
    );

    return (
      <VRMManagerContext.Provider value={manager}>
        <div
          ref={containerRef}
          className={className}
          style={{
            position: 'relative',
            width: '100%',
            height: '100%',
            ...style,
          }}
        >
          {loading && (
            <div
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(0, 0, 0, 0.8)',
                color: 'white',
                zIndex: 10,
              }}
            >
              <div>Loading VRM...</div>
              <div>{loadingProgress}%</div>
            </div>
          )}

          {error && (
            <div
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(255, 0, 0, 0.1)',
                color: 'red',
                padding: '20px',
                zIndex: 10,
              }}
            >
              <div>Error loading VRM</div>
              <div style={{ fontSize: '14px', marginTop: '10px' }}>{error.message}</div>
            </div>
          )}

          {children}
        </div>
      </VRMManagerContext.Provider>
    );
  }
);

export function useVRMManager(): VRMManager | null {
  return useContext(VRMManagerContext);
}
