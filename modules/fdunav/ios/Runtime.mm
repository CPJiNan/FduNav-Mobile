#import <Foundation/Foundation.h>
#include <vector>
#include <cstring>
#include <NodeMobile/NodeMobile.h>
extern "C" void FduNavStart(const char* script, const char* config) {
    std::vector<char> storage;
    std::vector<size_t> offsets;
    for (auto arg : {"node",script,config}) {
        offsets.push_back(storage.size());
        storage.insert(storage.end(),arg,arg+strlen(arg)+1);
    }
    char* args[] = {storage.data(),storage.data()+offsets[1],storage.data()+offsets[2],nullptr};
    node_start(3,args);
}
