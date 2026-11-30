import React, { useState } from 'react';
import { getConfig } from '../../config';
import { Card } from '../../ui/Card';
import { Notice } from '../../ui/Notice';
import { SessionExpired } from '../../ui/SessionExpired';
import { ImageList } from './ImageList';
import { ImagePicker } from './ImagePicker';
import { MAX_IMAGES } from './images';
import { useImageUpload, type UploadFile } from './useImageUpload';

export interface EventImagesProps {
  imageKeys: string[];
  setImageKeys(keys: string[]): void;
}

export function EventImages({ imageKeys, setImageKeys }: EventImagesProps) {
  const { upload, uploading, error, unauthorized, previews, forget } = useImageUpload();
  const [busyKeys, setBusyKeys] = useState(0);

  if (unauthorized) return <SessionExpired pool="user" />;

  const onPick = async (file: UploadFile) => {
    setBusyKeys((n) => n + 1);
    try {
      const key = await upload(file);
      setImageKeys([...imageKeys, key]);
    } catch {
      // error is exposed by the hook; list stays unchanged
    } finally {
      setBusyKeys((n) => n - 1);
    }
  };

  const onChange = (keys: string[]) => {
    imageKeys.filter((k) => !keys.includes(k)).forEach((k) => forget(k));
    setImageKeys(keys);
  };

  return (
    <Card title="Bilder">
      {error ? <Notice variant="error" message={error} testID="image-upload-error" /> : null}
      <ImageList
        keys={imageKeys}
        previews={previews}
        cloudfrontDomain={getConfig().cloudfrontDomain}
        onChange={onChange}
        picker={
          <ImagePicker
            onPick={onPick}
            busy={uploading}
            disabled={uploading || busyKeys > 0 || imageKeys.length >= MAX_IMAGES}
          />
        }
      />
    </Card>
  );
}
