// The RAW file extensions Banditur converts. One list for the interface (here), the native side
// (`raw_converter::raw_extensions()`), both read from shared/raw-extensions.json.
import raw from '../../shared/raw-extensions.json' with { type: 'json' };

export const RAW_EXT = raw;
