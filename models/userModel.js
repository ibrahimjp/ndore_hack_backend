import mongoose from "mongoose";

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  image: {
    type: String,
    default:"https://i.pinimg.com/736x/b9/aa/0f/b9aa0f112ac344f7f0a7254ffa94c42c.jpg",
  },
  address: { type: Object, default: { line1: "Google Siuu", line2: "" } },
  phone: { type: String, default: "" },
  gender: { type: String, default: "Not Selected" },
  dob: { type: String, default: "Not Selected" },
});

const userModel = mongoose.models.user || mongoose.model("user", userSchema);

export default userModel;
