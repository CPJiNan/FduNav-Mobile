#include <jni.h>
#include <cstdlib>
#include <string>
#include <vector>

namespace node { int Start(int, char**); }

static std::string readString(JNIEnv* env, jstring input) {
    const char* value = env->GetStringUTFChars(input, nullptr);
    std::string text(value);
    env->ReleaseStringUTFChars(input, value);
    return text;
}

extern "C" JNIEXPORT jint JNICALL
Java_top_cpjinan_fdunav_RuntimeService_boot(JNIEnv* env, jobject, jstring script, jstring config, jstring home, jstring cache) {
    setenv("TMPDIR", readString(env,cache).c_str(), 1);
    setenv("HOME", readString(env,home).c_str(), 1);
    std::vector<char> buffer;
    std::vector<size_t> offsets;
    for (const auto& arg : {std::string("node"),readString(env,script),readString(env,config)}) {
        offsets.push_back(buffer.size());
        buffer.insert(buffer.end(),arg.begin(),arg.end());
        buffer.push_back(0);
    }
    char* args[] = {buffer.data(),buffer.data()+offsets[1],buffer.data()+offsets[2],nullptr};
    return node::Start(3,args);
}
