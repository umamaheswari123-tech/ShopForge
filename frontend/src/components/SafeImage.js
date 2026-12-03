import React, { useState, useEffect } from "react";
import { FALLBACK_IMG, imgSrc } from "../utils/format";

const SafeImage = ({ src, alt, ...rest }) => {
  const [current, setCurrent] = useState(imgSrc(src) || FALLBACK_IMG);
  useEffect(() => setCurrent(imgSrc(src) || FALLBACK_IMG), [src]);
  return (
    <img
      src={current}
      alt={alt}
      loading="lazy"
      onError={() => current !== FALLBACK_IMG && setCurrent(FALLBACK_IMG)}
      {...rest}
    />
  );
};

export default SafeImage;
