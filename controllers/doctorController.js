import doctorModel from "../models/doctorModel.js";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import appointmentModel from "../models/appointmentModel.js";
import validator from "validator";
import chatModel from "../models/chatModel.js";
import userModel from "../models/userModel.js";
import { v2 as cloudinary } from "cloudinary";
import fs from "fs";

const changeAvailability = async (req, res) => {
  try {
    const { docId } = req.body;
    const docData = await doctorModel.findById(docId);
    await doctorModel.findByIdAndUpdate(docId, {
      available: !docData.available,
    });
    res.status(200).json({
      success: true,
      message: "Doctor availability status changed successfully",
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

const doctorList = async (req, res) => {
  try {
    const doctors = await doctorModel.find({}).select(["-password", "-email"]);
    // Ensure available_slots is included in the response
    const doctorsWithSlots = doctors.map(doctor => {
      const doctorObj = doctor.toObject();
      return {
        ...doctorObj,
        available_slots: doctorObj.available_slots || {},
      };
    });
    res.status(200).json({
      success: true,
      doctors: doctorsWithSlots,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API for doctor signup
const signupDoctor = async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      speciality,
      degree,
      experience,
      about,
      fees,
      address,
    } = req.body;

    // Check for required fields with better validation
    const missingFields = [];
    if (!name || name.trim() === "") missingFields.push("name");
    if (!email || email.trim() === "") missingFields.push("email");
    if (!password || password.trim() === "") missingFields.push("password");
    if (!speciality || speciality.trim() === "") missingFields.push("speciality");
    if (!degree || degree.trim() === "") missingFields.push("degree");
    if (!experience || experience.trim() === "") missingFields.push("experience");
    if (!about || about.trim() === "") missingFields.push("about");
    if (!fees || fees === "" || isNaN(Number(fees))) missingFields.push("fees");
    if (!address || address.trim() === "") missingFields.push("address");

    if (missingFields.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Please fill all required fields. Missing: ${missingFields.join(", ")}`,
      });
    }

    // Validate email format
    if (!validator.isEmail(email)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid email address.",
      });
    }

    // Validate password length
    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters long.",
      });
    }

    // Check if email already exists
    const existingDoctor = await doctorModel.findOne({ email });
    if (existingDoctor) {
      return res.status(400).json({
        success: false,
        message: "This email address is already in use. Please use a different one.",
      });
    }

    // Hash the password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // Parse address if it's a string
    let addressObj;
    try {
      if (typeof address === "string") {
        addressObj = JSON.parse(address);
      } else if (typeof address === "object") {
        addressObj = address;
      } else {
        return res.status(400).json({
          success: false,
          message: "Invalid address format. Address must be a valid object.",
        });
      }

      // Validate address object has required fields
      if (!addressObj.street || !addressObj.city || !addressObj.state || !addressObj.pincode) {
        return res.status(400).json({
          success: false,
          message: "Address must include street, city, state, and pincode.",
        });
      }
    } catch (parseError) {
      return res.status(400).json({
        success: false,
        message: `Invalid address format: ${parseError.message}`,
      });
    }

    // Create doctor object (image is optional for signup, can be added later)
    const doctorData = {
      name: name.trim(),
      email: email.trim().toLowerCase(),
      password: hashedPassword,
      speciality: speciality.trim(),
      degree: degree.trim(),
      experience: experience.trim(),
      about: about.trim(),
      fees: Number(fees),
      address: addressObj,
      image: "https://res.cloudinary.com/demo/image/upload/w_400,h_400,c_crop,g_face,r_max/w_200/lady.jpg", // Default placeholder image
      date: Date.now(),
      available: true,
      slots_booked: {},
      available_slots: {},
    };

    const newDoctor = new doctorModel(doctorData);
    await newDoctor.save();

    // Generate token for automatic login after signup
    const token = jwt.sign({ id: newDoctor._id }, process.env.JWT_SECRET);

    return res.status(201).json({
      success: true,
      token,
      message: "Doctor account created successfully",
    });
  } catch (error) {
    console.error("Signup error:", error);
    return res.status(400).json({
      success: false,
      message: error.message || "An error occurred during signup. Please try again.",
    });
  }
};

// API for doctor login
const loginDoctor = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Required fields are empty.",
      });
    }

    const doctor = await doctorModel.findOne({ email });

    if (!doctor) {
      return res.status(404).json({
        success: false,
        message: "Invalid email",
      });
    }

    const isMatch = await bcrypt.compare(password, doctor.password);

    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Password is incorrect",
      });
    }

    const token = jwt.sign(
      { id: doctor._id },
      process.env.JWT_SECRET
      // {expiresIn: "1h",}
    );

    return res.status(200).json({
      success: true,
      token,
    });
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: error.message,
    });
  }
};

// API to get doctor's own appointments only
const appointmentsDoctor = async (req, res) => {
  try {
    const { docId } = req.user;
    const appointments = await appointmentModel.find({ docId: String(docId) });

    res.status(200).json({
      success: true,
      appointments,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to make appointment completed for doctor portal
const appointmentComplete = async (req, res) => {
  try {
    const { docId } = req.user;
    const { appointmentId } = req.body;

    const appointmentData = await appointmentModel.findById(appointmentId);

    if (appointmentData && String(appointmentData.docId) === String(docId)) {
      await appointmentModel.findByIdAndUpdate(appointmentId, {
        isCompleted: true,
      });

      return res.status(200).json({
        success: true,
        message: "Appointment Completed.",
      });
    } else {
      return res.status(403).json({
        success: false,
        message: "Unauthorized. This appointment does not belong to you.",
      });
    }
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to make appointment cancel for doctor portal
const appointmentCancel = async (req, res) => {
  try {
    const { docId } = req.user;
    const { appointmentId } = req.body;

    const appointmentData = await appointmentModel.findById(appointmentId);

    if (appointmentData && String(appointmentData.docId) === String(docId)) {
      await appointmentModel.findByIdAndUpdate(appointmentId, {
        cancelled: true,
      });

      return res.status(200).json({
        success: true,
        message: "Appointment Cancelled.",
      });
    } else {
      return res.status(403).json({
        success: false,
        message: "Unauthorized. This appointment does not belong to you.",
      });
    }
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to get dashboard data for doctor portal
const doctorDashboard = async (req, res) => {
  try {
    const { docId } = req.user;

    // Filter appointments by the logged-in doctor's ID
    const appointments = await appointmentModel.find({ docId: String(docId) }).sort({ date: -1 });

    let earning = 0;
    appointments.forEach((item) => {
      if (item.isCompleted || item.payment) {
        earning += item.amount;
      }
    });

    let patients = [];
    appointments.forEach((item) => {
      if (!patients.includes(String(item.userId))) {
        patients.push(String(item.userId));
      }
    });

    const latestAppointments = appointments.slice(0, 5);

    const dashData = {
      earning,
      appointments: appointments.length,
      patients: patients.length,
      latestAppointments,
    };

    res.status(200).json({
      success: true,
      dashData,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to get doctor profile for doctor portal
const doctorProfile = async (req, res) => {
  try {
    const { docId } = req.user;

    const profileData = await doctorModel.findById(docId).select("-password");

    res.status(200).json({
      success: true,
      profileData,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to update doctor profile for doctor portal
const updateDoctorProfile = async (req, res) => {
  try {
    const { docId } = req.user;
    const body = req.body || {};
    
    let updateData = {};
    
    // Handle text fields - check both body and req.body for FormData
    const name = body.name || req.body.name;
    const degree = body.degree || req.body.degree;
    const experience = body.experience || req.body.experience;
    const about = body.about || req.body.about;
    const speciality = body.speciality || req.body.speciality;
    const fees = body.fees !== undefined ? body.fees : req.body.fees;
    const available = body.available !== undefined ? body.available : req.body.available;
    const address = body.address || req.body.address;
    
    if (name) updateData.name = String(name).trim();
    if (degree) updateData.degree = String(degree).trim();
    if (experience) updateData.experience = String(experience).trim();
    if (about) updateData.about = String(about).trim();
    if (speciality) updateData.speciality = String(speciality).trim();
    if (fees !== undefined && fees !== null && fees !== "") updateData.fees = Number(fees);
    if (available !== undefined && available !== null && available !== "") {
      updateData.available = available === "true" || available === true || available === "True";
    }
    
    // Handle address
    if (address) {
      try {
        const addressObj = typeof address === "string" ? JSON.parse(address) : address;
        updateData.address = addressObj;
      } catch (parseError) {
        return res.status(400).json({
          success: false,
          message: `Invalid address format: ${parseError.message}`,
        });
      }
    }
    
    // Handle image upload
    if (req.file) {
      try {
        // Configure Cloudinary if not already configured
        if (!cloudinary.config().cloud_name) {
          cloudinary.config({
            cloud_name: process.env.CLOUDINARY_NAME,
            api_key: process.env.CLOUDINARY_API_KEY,
            api_secret: process.env.CLOUDINARY_SECRET_KEY || process.env.CLOUDINARY_API_SECRET,
          });
        }
        
        // Upload to Cloudinary
        const result = await cloudinary.uploader.upload(req.file.path, {
          folder: "doctor-profiles",
          resource_type: "image",
        });
        
        updateData.image = result.secure_url;
        
        // Delete local file
        fs.unlinkSync(req.file.path);
      } catch (uploadError) {
        // Delete local file if upload fails
        if (req.file && req.file.path && fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
        return res.status(400).json({
          success: false,
          message: `Image upload failed: ${uploadError.message}`,
        });
      }
    }
    
    await doctorModel.findByIdAndUpdate(docId, updateData);

    res.status(200).json({
      success: true,
      message: "Doctor Profile Updated.",
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to get chat history (all conversations with users)
const getDoctorChatHistory = async (req, res) => {
  try {
    const { docId } = req.user;

    // Get all unique user IDs the doctor has chatted with
    const chats = await chatModel.find({ docId: String(docId) }).sort({ timestamp: -1 });
    
    // Group by user ID and get the latest message for each conversation
    const conversationsMap = new Map();
    
    for (const chat of chats) {
      if (!conversationsMap.has(chat.userId)) {
        const user = await userModel.findById(chat.userId).select("name email image");
        conversationsMap.set(chat.userId, {
          userId: String(chat.userId),
          user: user?.name || "Unknown User",
          avatar: user?.image || "",
          lastMessage: chat.message,
          lastMessageTime: chat.timestamp,
          unread: 0,
        });
      }
    }

    const conversations = Array.from(conversationsMap.values());

    res.status(200).json({
      success: true,
      conversations,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to get messages with a specific user
const getUserMessages = async (req, res) => {
  try {
    const { docId } = req.user;
    const { userId } = req.params;

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: "User ID is required.",
      });
    }

    // Verify user exists
    const user = await userModel.findById(userId).select("-password");
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    // Get all messages between doctor and user
    const messages = await chatModel
      .find({
        userId: String(userId),
        docId: String(docId),
      })
      .sort({ timestamp: 1 });

    res.status(200).json({
      success: true,
      messages,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        image: user.image,
      },
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to send message as doctor
const sendDoctorMessage = async (req, res) => {
  try {
    const { docId } = req.user;
    const { userId, message } = req.body;

    if (!userId || !message) {
      return res.status(400).json({
        success: false,
        message: "User ID and message are required.",
      });
    }

    // Verify user exists
    const user = await userModel.findById(userId).select("-password");
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    // Create chat message
    const chatData = {
      userId: String(userId),
      docId: String(docId),
      message: message.trim(),
      sender: "doctor",
    };

    const newChat = new chatModel(chatData);
    const chat = await newChat.save();

    res.status(200).json({
      success: true,
      message: "Message sent successfully.",
      chat,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to get doctor slots
const getDoctorSlots = async (req, res) => {
  try {
    const { docId } = req.user;
    
    const doctor = await doctorModel.findById(docId).select("available_slots slots_booked");
    
    if (!doctor) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found.",
      });
    }

    res.status(200).json({
      success: true,
      available_slots: doctor.available_slots || {},
      slots_booked: doctor.slots_booked || {},
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to update doctor slots
const updateDoctorSlots = async (req, res) => {
  try {
    const { docId } = req.user;
    const { available_slots } = req.body;

    // Validate that available_slots is an object
    if (!available_slots || typeof available_slots !== "object" || Array.isArray(available_slots)) {
      return res.status(400).json({
        success: false,
        message: "Invalid slots data. Slots must be an object.",
      });
    }

    // Validate that all values in available_slots are arrays
    for (const [date, slots] of Object.entries(available_slots)) {
      if (!Array.isArray(slots)) {
        return res.status(400).json({
          success: false,
          message: `Invalid slots data for date ${date}. Slots must be an array.`,
        });
      }
    }

    await doctorModel.findByIdAndUpdate(docId, { available_slots });

    res.status(200).json({
      success: true,
      message: "Slots updated successfully.",
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

export {
  changeAvailability,
  doctorList,
  loginDoctor,
  signupDoctor,
  appointmentsDoctor,
  appointmentComplete,
  appointmentCancel,
  doctorDashboard,
  doctorProfile,
  updateDoctorProfile,
  getDoctorChatHistory,
  getUserMessages,
  sendDoctorMessage,
  getDoctorSlots,
  updateDoctorSlots,
};
