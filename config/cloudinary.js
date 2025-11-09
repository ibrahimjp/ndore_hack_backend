import { v2 as cloudinary } from "cloudinary";

const connectCloudinary = () => {
  try {
    // Check if environment variables are set
    const cloudName = process.env.CLOUDINARY_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_SECRET_KEY || process.env.CLOUDINARY_API_SECRET;

    if (!cloudName || !apiKey || !apiSecret) {
      return false;
    }

    // Cloudinary cloud names are case-sensitive but typically lowercase
    // Trim and ensure no extra spaces
    const trimmedCloudName = cloudName.trim();
    const trimmedApiKey = apiKey.trim();
    const trimmedApiSecret = apiSecret.trim();
    
    cloudinary.config({
      cloud_name: trimmedCloudName,
      api_key: trimmedApiKey,
      api_secret: trimmedApiSecret,
    });

    // Verify configuration
    const config = cloudinary.config();
    if (config.cloud_name && config.api_key && config.api_secret) {
      return true;
    } else {
      return false;
    }
  } catch (error) {
    return false;
  }
};

export default connectCloudinary;